import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import ErrorBoundary from './components/UI/ErrorBoundary';
import LandingPage from './pages/LandingPage';
import ChatPage from './pages/ChatPage';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Settings from './pages/Settings';
import ApprovalCenterPage from './pages/ApprovalCenterPage';
import MissionControlPage from './pages/MissionControlPage';
import CheckoutPage from './pages/CheckoutPage';
import EmailAssistantPage from './pages/EmailAssistantPage';
import PrivacyPolicyPage from './pages/PrivacyPolicyPage';
import TermsOfServicePage from './pages/TermsOfServicePage';
import NotFound from './pages/NotFound';
import WorkspaceLoader from './components/UI/WorkspaceLoader';

// Protected Route Wrapper
const ProtectedRoute = ({ children }) => {
  const { user, token, loading } = useAuth();

  if (loading) {
    return (
      <WorkspaceLoader
        title="Initializing DOERA AI workspace"
        subtitle="Verifying session & synchronizing autonomous agents..."
      />
    );
  }

  if (!token && !user) {
    return <Navigate to="/" replace />;
  }

  return children;
};

// Public Route Wrapper — keeps already-logged-in users inside /chat until they explicitly log out
const PublicGuestRoute = ({ children }) => {
  const { user, token, loading } = useAuth();

  if (loading && (token || user)) {
    return (
      <WorkspaceLoader
        title="Restoring DOERA AI session"
        subtitle="Signing you back into your workspace..."
      />
    );
  }

  if (token || user) {
    return <Navigate to="/chat" replace />;
  }

  return children;
};

function App() {
  return (
    <Router>
      <ErrorBoundary>
        <AuthProvider>
          <ChatProvider>
            <Routes>
              {/* Public Landing Page at Root / (redirects to /chat if already logged in) */}
              <Route path="/" element={<PublicGuestRoute><LandingPage /></PublicGuestRoute>} />
              
              {/* Authenticated Chat Workspace at /chat */}
              <Route
                path="/chat"
                element={
                  <ProtectedRoute>
                    <ChatPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/research"
                element={
                  <ProtectedRoute>
                    <ChatPage />
                  </ProtectedRoute>
                }
              />
              
              <Route path="/login" element={<PublicGuestRoute><Login /></PublicGuestRoute>} />
              <Route path="/signup" element={<PublicGuestRoute><Signup /></PublicGuestRoute>} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="/terms" element={<TermsOfServicePage />} />
              <Route
                path="/settings"
                element={
                  <ProtectedRoute>
                    <Settings />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/approvals"
                element={
                  <ProtectedRoute>
                    <ApprovalCenterPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/missions"
                element={
                  <ProtectedRoute>
                    <MissionControlPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/email"
                element={
                  <ProtectedRoute>
                    <EmailAssistantPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/checkout"
                element={
                  <ProtectedRoute>
                    <CheckoutPage />
                  </ProtectedRoute>
                }
              />
              <Route path="/404" element={<NotFound />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ChatProvider>
        </AuthProvider>
      </ErrorBoundary>
    </Router>
  );
}

export default App;
