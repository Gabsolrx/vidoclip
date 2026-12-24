import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { ToolId } from '../../types/media';
import { apiFetch, setCsrfToken } from '../../config/api';
import { VidoclipLogo } from '../common/VidoclipLogo';

export const AuthPage: React.FC = () => {
  const { user, setUser, logout, navigateTo, addToast, jobs, notifyAdminDatabaseUpdate } = useApp();

  const [initialForceSignup] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('vidoclip_auth_mode') === 'signup';
    } catch {
      return false;
    }
  });

  const [pendingTool] = useState<ToolId | null>(() => {
    try {
      return (sessionStorage.getItem('vidoclip_pending_tool') as ToolId) || null;
    } catch {
      return null;
    }
  });

  const [forceSignUpForm, setForceSignUpForm] = useState<boolean>(initialForceSignup);
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');

  useEffect(() => {
    try {
      const requestedMode = sessionStorage.getItem('vidoclip_auth_mode');
      if (requestedMode === 'signup') {
        sessionStorage.removeItem('vidoclip_auth_mode');
        setMode('signup');
        setForceSignUpForm(true);
      } else if (requestedMode === 'signin') {
        sessionStorage.removeItem('vidoclip_auth_mode');
        setMode('signin');
      }
    } catch {
      // Ignore storage errors
    }
  }, []);
  
  // Sign In Form State
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Sign Up Form State
  const [signUpName, setSignUpName] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [signUpConfirmPassword, setSignUpConfirmPassword] = useState('');
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);

  // Password Recovery State
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Live password strength calculation
  const getPasswordStrength = (pass: string) => {
    if (!pass) return { score: 0, label: '', color: 'bg-slate-700' };
    let score = 0;
    if (pass.length >= 8) score += 1;
    if (/[A-Z]/.test(pass)) score += 1;
    if (/[0-9]/.test(pass)) score += 1;
    if (/[^A-Za-z0-9]/.test(pass)) score += 1;

    if (score <= 1) return { score: 25, label: 'Weak', color: 'bg-rose-500' };
    if (score === 2) return { score: 50, label: 'Fair', color: 'bg-amber-500' };
    if (score === 3) return { score: 75, label: 'Good', color: 'bg-sky-500' };
    return { score: 100, label: 'Strong', color: 'bg-emerald-500' };
  };

  const strength = getPasswordStrength(signUpPassword);

  const completeAuthAndRedirect = (
    newUser: { email: string; name: string; plan: 'free' | 'pro' },
    csrfToken?: string | null
  ) => {
    if (csrfToken) {
      setCsrfToken(csrfToken);
    }
    setUser(newUser);
    notifyAdminDatabaseUpdate();

    let destination: ToolId = 'projects';
    try {
      const savedPending = sessionStorage.getItem('vidoclip_pending_tool') as ToolId | null;
      if (savedPending) {
        sessionStorage.removeItem('vidoclip_pending_tool');
        destination = savedPending;
      }
    } catch {
      // Ignore storage errors
    }
    navigateTo(destination);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signInEmail.trim()) {
      addToast('error', 'Please enter your email address');
      return;
    }
    if (!signInPassword) {
      addToast('error', 'Please enter your password');
      return;
    }

    setIsSubmitting(true);
    const displayName = signInEmail.split('@')[0];
    const defaultName = displayName.charAt(0).toUpperCase() + displayName.slice(1);

    try {
      const res = await apiFetch('/api/users/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: signInEmail.trim(),
          password: signInPassword,
          fallbackName: defaultName,
          rememberMe,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.user) {
        addToast('error', 'Sign In Failed', data?.error || 'Invalid email or password.');
        return;
      }

      const resolvedUser = {
        email: data.user.email || signInEmail.trim(),
        name: data.user.fullName || defaultName,
        plan: data.user.plan === 'pro' ? ('pro' as const) : ('free' as const),
      };
      setForceSignUpForm(false);
      addToast('success', 'Welcome back!', `Signed in as ${resolvedUser.name} (${resolvedUser.email})`);
      completeAuthAndRedirect(resolvedUser, data.csrfToken || null);
    } catch {
      addToast('error', 'Connection Error', 'Unable to verify your credentials right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signUpName.trim()) {
      addToast('error', 'Please enter your full name');
      return;
    }
    if (!signUpEmail.trim()) {
      addToast('error', 'Please enter a valid email address');
      return;
    }
    if (!signUpPassword || signUpPassword.length < 6) {
      addToast('error', 'Password must be at least 6 characters long');
      return;
    }
    if (signUpPassword !== signUpConfirmPassword) {
      addToast('error', 'Passwords do not match');
      return;
    }
    if (!agreeTerms) {
      addToast('error', 'Please agree to the Terms of Service to continue');
      return;
    }

    setIsSubmitting(true);
    const newUser = {
      email: signUpEmail.trim(),
      name: signUpName.trim(),
      plan: 'free' as const,
    };

    try {
      const res = await apiFetch('/api/users/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: newUser.name,
          email: newUser.email,
          plan: newUser.plan,
          password: signUpPassword,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.user) {
        addToast('error', 'Registration Failed', payload?.error || 'Could not create account.');
        return;
      }

      const verifiedUser = {
        email: payload.user.email || newUser.email,
        name: payload.user.fullName || newUser.name,
        plan: payload.user.plan === 'pro' ? ('pro' as const) : ('free' as const),
      };
      setForceSignUpForm(false);
      addToast('success', 'Account created!', 'Welcome to vidoclip. Your tools are now unlocked.');
      completeAuthAndRedirect(verifiedUser, payload.csrfToken || null);
    } catch {
      addToast('error', 'Connection Error', 'Unable to create your account right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    addToast('info', 'Signed out successfully');
  };

  const handleSendPasswordReset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) {
      addToast('error', 'Please enter your email address');
      return;
    }
    addToast(
      'info',
      'Email Reset Unavailable',
      'Automated password-reset emails are not configured yet. Please contact the workspace administrator or sign up with a new account.'
    );
    setShowForgotPassword(false);
    setForgotEmail('');
  };

  // If already logged in via HTTP-only session and not explicitly opening the sign-up form, show user account profile hub
  if (user && !forceSignUpForm) {
    return (
      <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-12 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
        {/* Strip background backdrop */}
        <div className="absolute top-0 left-0 right-0 h-[480px] pointer-events-none overflow-hidden z-0 select-none opacity-40">
          <img
            src="/assets/aistudio/strip_background.png"
            alt="Backdrop"
            className="w-full h-full object-cover object-top"
          />
          <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#080B16] to-transparent" />
        </div>

        <div className="max-w-2xl mx-auto space-y-8 relative z-10">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121A2D] border border-cyan-500/30 text-xs font-semibold text-cyan-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>ACTIVE ACCOUNT</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-black text-white">Your Account</h1>
            <p className="text-sm text-slate-400">Manage your credentials, projects library, and creative tools</p>
          </div>

          <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6 shadow-2xl">
            {/* User Details Card */}
            <div className="flex items-center gap-4 border-b border-slate-800 pb-6">
              <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-violet-600 to-cyan-500 flex items-center justify-center text-2xl font-black text-white shadow-lg shadow-violet-600/30">
                {(user.name || user.email).charAt(0).toUpperCase()}
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold text-white">{user.name || user.email}</h2>
                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-violet-500/20 text-violet-300 border border-violet-500/40">
                    {user.plan} CREATOR
                  </span>
                </div>
                <p className="text-xs text-slate-400">{user.email}</p>
                <div className="text-[11px] text-emerald-400 flex items-center gap-1.5 pt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>Authenticated & Session Active</span>
                </div>
              </div>
            </div>

            {/* Quick Stats */}
            <div className="grid grid-cols-2 gap-4">
              <div className="bg-[#0E1425] p-4 rounded-2xl border border-slate-800 text-left">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                  Library Projects
                </span>
                <span className="text-2xl font-black text-white mt-1 block">
                  {jobs.length}
                </span>
                <span className="text-[11px] text-slate-500">Saved jobs & files</span>
              </div>
              <div className="bg-[#0E1425] p-4 rounded-2xl border border-slate-800 text-left">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                  Access Level
                </span>
                <span className="text-2xl font-black text-cyan-400 mt-1 block">
                  Unlimited
                </span>
                <span className="text-[11px] text-slate-500">All tools & exports</span>
              </div>
            </div>

            {/* Quick Action Navigation */}
            <div className="space-y-2 pt-2">
              <button
                onClick={() => navigateTo('projects')}
                className="w-full py-3.5 rounded-xl font-bold text-xs sm:text-sm text-white bg-gradient-to-r from-violet-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 shadow-lg shadow-violet-600/20 transition flex items-center justify-center gap-2"
              >
                <span>View My Projects Library ({jobs.length})</span>
              </button>

              <button
                onClick={() => navigateTo('ai-video-creator')}
                className="w-full py-3 rounded-xl font-semibold text-xs sm:text-sm text-slate-200 bg-[#0E1425] hover:bg-slate-800 border border-slate-700 transition"
              >
                Launch AI Video Creator
              </button>

              <button
                onClick={() => navigateTo('admin')}
                className="w-full py-3 rounded-xl font-semibold text-xs sm:text-sm text-cyan-300 bg-[#0E1425] hover:bg-slate-800 border border-cyan-500/30 transition"
              >
                Open Admin Dashboard
              </button>

              <button
                onClick={handleSignOut}
                className="w-full py-3 rounded-xl font-semibold text-xs text-rose-400 hover:text-white hover:bg-rose-950/40 border border-rose-900/40 transition"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#080B16] text-[#F8FAFC] font-[Poppins] py-10 px-4 sm:px-6 lg:px-8 relative overflow-hidden flex flex-col justify-center">
      {/* Background authentic neon strip accent */}
      <div className="absolute top-0 left-0 right-0 h-[500px] pointer-events-none overflow-hidden z-0 select-none opacity-50">
        <img
          src="/assets/aistudio/strip_background.png"
          alt="Backdrop"
          className="w-full h-full object-cover object-top"
        />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#080B16] to-transparent" />
      </div>

      <div className="max-w-md w-full mx-auto space-y-6 relative z-10">
        
        {/* Brand Header */}
        <div className="text-center space-y-3">
          <div className="inline-block">
            <button 
              onClick={() => navigateTo('home')}
              className="flex items-center justify-center gap-2 mx-auto hover:opacity-90 transition"
            >
              <VidoclipLogo size="md" />
              <span className="text-2xl font-black text-white tracking-tight">
                vido<span className="text-transparent bg-clip-text bg-gradient-to-r from-violet-400 to-cyan-400">clip</span>
              </span>
            </button>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
            {mode === 'signin' ? 'Sign In' : 'Create Account'}
          </h1>
          <p className="text-xs text-slate-300">
            {mode === 'signin'
              ? 'Enter your email and password to access your workspace library'
              : 'Create a free account the first time you use vidoclip to unlock all tools'}
          </p>
          {pendingTool && (
            <div className="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-300 font-semibold">
              First-time users must sign up before using any tool. Once registered, you will be taken straight to your selected tool.
            </div>
          )}
        </div>

        {/* Form Container (No Sign Up tab bar beside Sign In) */}
        <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
          
          {mode === 'signin' ? (
            /* SIGN IN FORM */
            <form onSubmit={handleSignIn} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={signInEmail}
                  onChange={(e) => setSignInEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowForgotPassword(true)}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 font-semibold"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showSignInPassword ? 'text' : 'password'}
                    required
                    value={signInPassword}
                    onChange={(e) => setSignInPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl pl-3.5 pr-10 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignInPassword(!showSignInPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 hover:text-white"
                  >
                    {showSignInPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {/* Remember Me */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="remember"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded bg-[#080B16] border-slate-700 text-cyan-500 focus:ring-0 focus:ring-offset-0"
                />
                <label htmlFor="remember" className="text-xs text-slate-300 cursor-pointer">
                  Remember me on this browser
                </label>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-xl font-bold text-xs sm:text-sm text-white bg-gradient-to-r from-cyan-500 via-indigo-600 to-violet-600 hover:from-cyan-400 hover:to-violet-500 shadow-xl shadow-cyan-500/20 transition transform active:scale-95 disabled:opacity-50"
              >
                {isSubmitting ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          ) : (
            /* SIGN UP FORM (when user toggles to register) */
            <form onSubmit={handleSignUp} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={signUpName}
                  onChange={(e) => setSignUpName(e.target.value)}
                  placeholder="Your Name"
                  className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={signUpEmail}
                  onChange={(e) => setSignUpEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showSignUpPassword ? 'text' : 'password'}
                    required
                    value={signUpPassword}
                    onChange={(e) => setSignUpPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full bg-[#080B16] border border-slate-700 rounded-xl pl-3.5 pr-10 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400 hover:text-white"
                  >
                    {showSignUpPassword ? 'Hide' : 'Show'}
                  </button>
                </div>

                {/* Password Strength Meter */}
                {signUpPassword && (
                  <div className="space-y-1 pt-1">
                    <div className="w-full bg-[#080B16] rounded-full h-1.5 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${strength.color}`}
                        style={{ width: `${strength.score}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>Strength: {strength.label}</span>
                      <span>Min 6 characters</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  value={signUpConfirmPassword}
                  onChange={(e) => setSignUpConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3.5 py-3 text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              {/* Agree Terms */}
              <div className="flex items-start gap-2 pt-1">
                <input
                  type="checkbox"
                  id="agree"
                  checked={agreeTerms}
                  onChange={(e) => setAgreeTerms(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded bg-[#080B16] border-slate-700 text-cyan-500 focus:ring-0 focus:ring-offset-0"
                />
                <label htmlFor="agree" className="text-xs text-slate-300 leading-snug cursor-pointer">
                  I agree to the Terms of Service & Privacy Policy
                </label>
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-xl font-bold text-xs sm:text-sm text-white bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-500 hover:from-violet-500 hover:to-cyan-400 shadow-xl shadow-violet-600/25 transition transform active:scale-95 disabled:opacity-50"
              >
                {isSubmitting ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>
          )}

          {/* Bottom Switcher Link */}
          <div className="text-center pt-2 border-t border-slate-800 text-xs text-slate-400">
            {mode === 'signin' ? (
              <p>
                Don't have an account?{' '}
                <button
                  type="button"
                  onClick={() => setMode('signup')}
                  className="text-cyan-400 hover:underline font-bold"
                >
                  Sign up
                </button>
              </p>
            ) : (
              <p>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => setMode('signin')}
                  className="text-cyan-400 hover:underline font-bold"
                >
                  Sign in
                </button>
              </p>
            )}
          </div>
        </div>

        {/* Back to Home Link */}
        <div className="text-center">
          <button
            onClick={() => navigateTo('home')}
            className="text-xs text-slate-400 hover:text-white transition"
          >
            Back to Home
          </button>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotPassword && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-[#121A2D] border border-slate-800 rounded-3xl p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-white">Reset Your Password</h3>
            <p className="text-xs text-slate-400">
              Enter the email associated with your account and we'll send you a password reset link.
            </p>
            <form onSubmit={handleSendPasswordReset} className="space-y-3">
              <input
                type="email"
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full bg-[#080B16] border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForgotPassword(false)}
                  className="px-3.5 py-2 rounded-xl text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-500 transition"
                >
                  Send Reset Link
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
