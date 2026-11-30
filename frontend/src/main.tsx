/**
 * [INPUT]: depends on react, react-dom/client, ./styles/globals.css, and App from ./App
 * [OUTPUT]: mounts React 19 root into #root
 * [POS]: application entry script loaded by index.html
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/globals.css'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
