import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { InstallLayout } from '../../src/pwa/InstallExperience'
import '../../src/index.css'
createRoot(document.getElementById('root')!).render(<BrowserRouter><Routes><Route element={<InstallLayout />}><Route path="*" element={<main><h1>Install preview</h1><label>Email<input type="email" /></label><a href="/login">Log in</a></main>} /></Route></Routes></BrowserRouter>)
