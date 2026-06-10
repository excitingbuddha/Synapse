import { Route, Routes, Navigate } from 'react-router-dom'
import TopNav from './components/TopNav'
import BoardPage from './components/BoardPage'
import WorkersPage from './components/WorkersPage'
import TemplatePage from './components/TemplatePage'
import HomeRedirect from './components/HomeRedirect'

export default function App() {
  return (
    <div className="app">
      <TopNav />
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/board/:boardId" element={<BoardPage />} />
        <Route path="/board/:boardId/template" element={<TemplatePage />} />
        <Route path="/workers" element={<WorkersPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}
