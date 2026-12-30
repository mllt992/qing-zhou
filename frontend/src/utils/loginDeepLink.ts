import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

// /?login=1 是面板既有的登录深链：受保护页面发现未登录时把用户送到这里。
//
// 地址栏里可能出现两种写法，HashRouter 只认第一种：
//   #/?login=1   —— 路由内部跳转产生的
//   /?login=1    —— 用户手输、或从邮件/收藏夹点进来的
// 访客首页伪装开启时第二种尤其重要：不认识它就等于把管理员关在自己的登录页外面。
//
// 读到的同时把参数从地址里删掉，并把「有人要求过登录」记在本地状态里：
// 删参数本身会触发一次重渲染，如果那时重新读地址，登录框会立刻被伪装页顶掉。
export function useLoginDeepLink(): boolean {
  const [searchParams, setSearchParams] = useSearchParams()
  const [requested, setRequested] = useState(hasLoginRequest)

  useEffect(() => {
    const inHash = searchParams.get('login') === '1'
    const inAddressBar =
      typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('login') === '1'
    if (!inHash && !inAddressBar) return
    setRequested(true)
    if (inHash) {
      const next = new URLSearchParams(searchParams)
      next.delete('login')
      setSearchParams(next, { replace: true })
    }
    if (inAddressBar) {
      const url = new URL(window.location.href)
      url.searchParams.delete('login')
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    }
  }, [searchParams, setSearchParams])

  return requested
}

function hasLoginRequest(): boolean {
  if (typeof window === 'undefined') return false
  if (new URLSearchParams(window.location.search).get('login') === '1') return true
  const hash = window.location.hash || ''
  const query = hash.indexOf('?')
  return query >= 0 && new URLSearchParams(hash.slice(query + 1)).get('login') === '1'
}
