import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './index.css'
import './lib/pwaInstall' // registers the install-prompt capture listener
import { captureReferral } from './lib/referral'

captureReferral() // keeps ?ref=dict-hub until the visitor signs in

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
)
