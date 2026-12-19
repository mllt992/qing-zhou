#!/usr/bin/env bash
# Shared immutable inputs for the release core and protocol regressions.
SB_TAG=v1.14.10
SB_COMMIT=b6687472371b340a3eb800beeba34d899c5df659
# Official 1.14.7+ requires this sing-vmess. It still contains the earlier
# Vision fixes (a0c58542bd9d, 9b95ab8c9478) and the 1.14.5 mux/xudp fixes
# (4acc92a6f6c6).
VMESS_VERSION=v0.2.9-0.20261130040717-f97239c0f17e
VMESS_COMMIT=f97239c0f17eb5f86b032be7631c423fd543227b
VMESS_SUM='h1:jrWUeEsBpvIs3fSVfXUfLy3UbN0jPfgEqZbpptaLTiA='
VMESS_MOD_SUM='h1:P11scgTxMxVVQ8dlM27yNm3Cro40mD0+gHbnqrNGDuY='
CORE_VERSION=1.14.10+qz-trojan.b85be9da
# v1.14.6 raised the module language version to go 1.26.0 and dropped a
# toolchain line. Upstream CI builds v1.14.10 with Go 1.26.12. The panel
# itself stays on Go 1.25; only the node-core build uses this pin.
SB_GO_VERSION=go1.26.12
# Historical 1.14.2 pin, used only by transport-buffer negative controls. Official
# 1.14.3 already contains the selected 07512b10 three-file backport, so the
# release build no longer applies that patch.
TRANSPORT_BASELINE_TAG=v1.14.2
TRANSPORT_BASELINE_COMMIT=af6e64c3b69e6132ebaee0e1a3d24e93903f6709
TRANSPORT_UPSTREAM_COMMIT=07512b1093aa38626fca00dbba07bc5d77375861
TRANSPORT_PATCH_SHA256=731a661d2121470feb6e04c64d0c6a2b6185819dac9c11fb50af06f2c87e9a44
# Project maintenance patch (not an upstream fix), see docs/CORE_TROJAN_HANDSHAKE_FIX.md.
# transport/trojan/service.go is unchanged from 1.14.2 through 1.14.10.
TROJAN_PATCH_SHA256=b85be9dae59431e59e431cdff004629ea43c869983f136e6fccf64cec50d48a7
