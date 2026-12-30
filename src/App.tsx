import React, { Suspense, lazy } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { AdsterraProvider } from './context/AdsterraContext';
import { AdsterraManager, AdsterraPlacement } from './components/ads/AdsterraManager';
import { Header } from './components/common/Header';
import { Footer } from './components/common/Footer';
import { ToastContainer } from './components/common/ToastContainer';
import { HomePage } from './components/home/HomePage';

const AccountModal = lazy(() =>
  import('./components/common/AccountModal').then((m) => ({ default: m.AccountModal }))
);
const VideoCompressor = lazy(() =>
  import('./components/tools/VideoCompressor').then((m) => ({ default: m.VideoCompressor }))
);
const ImageCompressor = lazy(() =>
  import('./components/tools/ImageCompressor').then((m) => ({ default: m.ImageCompressor }))
);
const ImageEditor = lazy(() =>
  import('./components/tools/ImageEditor').then((m) => ({ default: m.ImageEditor }))
);
const VideoDownloader = lazy(() =>
  import('./components/tools/VideoDownloader').then((m) => ({ default: m.VideoDownloader }))
);
const MediaConverter = lazy(() =>
  import('./components/tools/MediaConverter').then((m) => ({ default: m.MediaConverter }))
);
const SocialResizer = lazy(() =>
  import('./components/tools/SocialResizer').then((m) => ({ default: m.SocialResizer }))
);
const AiImageStudio = lazy(() =>
  import('./components/tools/AiImageStudio').then((m) => ({ default: m.AiImageStudio }))
);
const AiImageEditor = lazy(() =>
  import('./components/tools/AiImageEditor').then((m) => ({ default: m.AiImageEditor }))
);
const AiVideoCreator = lazy(() =>
  import('./components/tools/AiVideoCreator').then((m) => ({ default: m.AiVideoCreator }))
);
const BackgroundRemover = lazy(() =>
  import('./components/tools/BackgroundRemover').then((m) => ({ default: m.BackgroundRemover }))
);
const AiWriterAudioStudio = lazy(() =>
  import('./components/tools/AiWriterAudioStudio').then((m) => ({ default: m.AiWriterAudioStudio }))
);
const AllToolsPage = lazy(() =>
  import('./components/pages/AllToolsPage').then((m) => ({ default: m.AllToolsPage }))
);
const ProjectsPage = lazy(() =>
  import('./components/pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage }))
);
const PricingPage = lazy(() =>
  import('./components/pages/PricingPage').then((m) => ({ default: m.PricingPage }))
);
const FAQPage = lazy(() =>
  import('./components/pages/FAQPage').then((m) => ({ default: m.FAQPage }))
);
const AboutPage = lazy(() =>
  import('./components/pages/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const ContactPage = lazy(() =>
  import('./components/pages/ContactPage').then((m) => ({ default: m.ContactPage }))
);
const AuthPage = lazy(() =>
  import('./components/pages/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const LegalPages = lazy(() =>
  import('./components/pages/LegalPages').then((m) => ({ default: m.LegalPages }))
);
const AdminDashboard = lazy(() =>
  import('./components/pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const ToolRecentJobs = lazy(() =>
  import('./components/common/ToolRecentJobs').then((m) => ({ default: m.ToolRecentJobs }))
);

const RouteLoadingFallback: React.FC = () => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 flex items-center justify-center min-h-[50vh]">
    <div className="flex flex-col items-center gap-3 text-slate-400">
      <div className="w-8 h-8 rounded-full border-2 border-cyan-400/30 border-t-cyan-400 animate-spin" />
      <span className="text-xs font-medium tracking-wide">Loading workspace...</span>
    </div>
  </div>
);

const TOOL_PAGE_IDS = new Set([
  'ai-video-creator',
  'ai-image-studio',
  'ai-image-editor',
  'bg-remover',
  'ai-writer-audio',
  'video-compressor',
  'image-compressor',
  'image-editor',
  'video-downloader',
  'converter',
  'media-converter',
  'social-resizer',
]);

const PROTECTED_ROUTE_IDS = new Set([
  ...TOOL_PAGE_IDS,
  'projects',
]);

const MainRouter: React.FC = () => {
  const { activeTool, user, isAccountModalOpen } = useApp();

  if (activeTool === 'admin') {
    return (
      <div className="min-h-screen w-full overflow-x-hidden flex flex-col bg-[#080B16] text-[#F8FAFC] font-[Poppins,sans-serif] selection:bg-[#8B5CF6]/30 selection:text-[#22D3EE]">
        <main className="flex-1 w-full">
          <Suspense fallback={<RouteLoadingFallback />}>
            <AdminDashboard />
          </Suspense>
        </main>
        <ToastContainer />
      </div>
    );
  }

  const isProtectedWithoutAuth = PROTECTED_ROUTE_IDS.has(activeTool) && !user;

  return (
    <div className="min-h-screen flex flex-col bg-[#080B16] text-[#F8FAFC] font-[Poppins,sans-serif] selection:bg-[#8B5CF6]/30 selection:text-[#22D3EE]">
      <Header />

      <main className="flex-1">
        {isProtectedWithoutAuth ? (
          <Suspense fallback={<RouteLoadingFallback />}>
            <AuthPage />
          </Suspense>
        ) : activeTool === 'home' ? (
          <HomePage />
        ) : (
          <Suspense fallback={<RouteLoadingFallback />}>
            {activeTool === 'all-tools' && <AllToolsPage />}
            {activeTool === 'projects' && <ProjectsPage />}
            {activeTool === 'ai-video-creator' && <AiVideoCreator />}
            {activeTool === 'ai-image-studio' && <AiImageStudio />}
            {activeTool === 'ai-image-editor' && <AiImageEditor />}
            {activeTool === 'bg-remover' && <BackgroundRemover />}
            {activeTool === 'ai-writer-audio' && <AiWriterAudioStudio />}
            {activeTool === 'video-compressor' && <VideoCompressor />}
            {activeTool === 'image-compressor' && <ImageCompressor />}
            {activeTool === 'image-editor' && <ImageEditor />}
            {activeTool === 'video-downloader' && <VideoDownloader />}
            {(activeTool === 'converter' || activeTool === 'media-converter') && <MediaConverter />}
            {activeTool === 'social-resizer' && <SocialResizer />}
            {activeTool === 'pricing' && <PricingPage />}
            {activeTool === 'faq' && <FAQPage />}
            {activeTool === 'about' && <AboutPage />}
            {activeTool === 'contact' && <ContactPage />}
            {(activeTool === 'auth' || activeTool === 'login') && <AuthPage />}
            {activeTool === 'terms' && <LegalPages initialTab="terms" />}
            {activeTool === 'privacy' && <LegalPages initialTab="privacy" />}
            {(activeTool === 'dmca' || activeTool === 'copyright') && <LegalPages initialTab="copyright" />}

            {TOOL_PAGE_IDS.has(activeTool) && <ToolRecentJobs />}
          </Suspense>
        )}
      </main>

      {!isProtectedWithoutAuth && activeTool !== 'auth' && activeTool !== 'login' && (
        <AdsterraPlacement
          type="banner"
          placement="site-footer-banner"
          size="responsive"
          label="Advertisement"
          className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8"
          adClassName="mt-6"
        />
      )}

      <Footer />
      <ToastContainer />
      {isAccountModalOpen && (
        <Suspense fallback={null}>
          <AccountModal />
        </Suspense>
      )}
    </div>
  );
};

export function App() {
  return (
    <AppProvider>
      <AdsterraProvider>
        <AdsterraManager />
        <MainRouter />
      </AdsterraProvider>
    </AppProvider>
  );
}
export default App;
