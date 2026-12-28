"""Local, synthetic throughput smoke test for the --bandwidth node core."""
import concurrent.futures
import json
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time


def listener():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    sock.settimeout(12)
    return sock


def receive(sock, size):
    while size:
        chunk = sock.recv(size)
        if not chunk:
            raise RuntimeError("unexpected EOF")
        size -= len(chunk)


def transfer(proxy, target, user, upload):
    with socket.create_connection(proxy, timeout=12) as client:
        client.sendall(b"\x05\x01\x02")
        assert client.recv(2) == b"\x05\x02"
        client.sendall(b"\x01\x01" + user + b"\x01x")
        assert client.recv(2) == b"\x01\x00"
        client.sendall(b"\x05\x01\x00\x01" + socket.inet_aton("127.0.0.1") + struct.pack(">H", target.getsockname()[1]))
        assert client.recv(2) == b"\x05\x00"
        receive(client, 8)
        with target.accept()[0] as server:
            server.settimeout(12)
            sender, receiver = (client, server) if upload else (server, client)
            sender.sendall(bytes(250000))
            receive(receiver, 250000)


def udp_check(proxy):
    with socket.create_connection(proxy, timeout=12) as control, socket.socket(
        socket.AF_INET, socket.SOCK_DGRAM
    ) as client, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as server:
        for sock in (client, server):
            sock.bind(("127.0.0.1", 0))
            sock.settimeout(5)
        control.sendall(b"\x05\x01\x02")
        assert control.recv(2) == b"\x05\x02"
        control.sendall(b"\x01\x01a\x01x")
        assert control.recv(2) == b"\x01\x00"
        control.sendall(b"\x05\x03\x00\x01" + bytes(6))
        reply = control.makefile("rb").read(10)
        assert reply[:4] == b"\x05\x00\x00\x01", reply
        relay = ("127.0.0.1", int.from_bytes(reply[8:10], "big"))
        header = b"\x00\x00\x00\x01" + socket.inet_aton("127.0.0.1") + struct.pack(">H", server.getsockname()[1])
        packet = bytes(1200)
        time.sleep(0.6)
        start = time.monotonic()
        for _ in range(180):
            client.sendto(header + packet, relay)
            data, sender = server.recvfrom(2048)
            assert data == packet
            server.sendto(data, sender)
            assert client.recv(2048)[10:] == packet
        elapsed = time.monotonic() - start
        print("UDP echo elapsed", round(elapsed, 3))
        assert 1.1 < elapsed < 4


def run(binary):
    with listener() as sock, listener() as stats:
        proxy = sock.getsockname()
        api = "127.0.0.1:%d" % stats.getsockname()[1]
    rule = {"group": "one-plan", "upload_mbps": 1, "download_mbps": 2}
    config = {
        "log": {"level": "error"},
        "inbounds": [{"type": "mixed", "listen": proxy[0], "listen_port": proxy[1], "tag": "entry",
                      "users": [{"username": u, "password": "x"} for u in "ab"]}],
        "outbounds": [{"type": "direct", "tag": "direct"}],
        "experimental": {"v2ray_api": {"listen": api, "stats": {
            "enabled": True, "users": ["a", "b"], "qz_bandwidth": {"entry": {"a": rule, "b": rule}}}}},
    }
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "config.json"
        path.write_text(json.dumps(config))
        proc = subprocess.Popen([binary, "run", "-c", str(path)], cwd=tmp)
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError("node failed to start")
                try:
                    socket.create_connection(proxy, timeout=0.1).close()
                    break
                except OSError:
                    time.sleep(0.05)
            with concurrent.futures.ThreadPoolExecutor(2) as pool:
                for upload, rate in [(False, 2), (True, 1)]:
                    with listener() as a, listener() as b:
                        start = time.monotonic()
                        tasks = [pool.submit(transfer, proxy, s, u, upload) for s, u in [(a, b"a"), (b, b"b")]]
                        for task in tasks:
                            task.result()
                        elapsed = time.monotonic() - start
                        expected = (500000 - 65536) / (125000 * rate)
                        print("upload" if upload else "download", "elapsed", round(elapsed, 3), "expected", round(expected, 3))
                        assert expected * 0.95 <= elapsed <= expected + 2
            udp_check(proxy)
        finally:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == "__main__":
    run(str(Path(sys.argv[1]).resolve()))
