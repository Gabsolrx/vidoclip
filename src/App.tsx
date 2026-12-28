import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { AdsterraProvider } from './context/AdsterraContext';
import { AdsterraManager, AdsterraPlacement } from './components/ads/AdsterraManager';
import { Header } from './components/common/Header';
import { Footer } from './components/common/Footer';
import { ToastContainer } from './components/common/ToastContainer';
import { AccountModal } from './components/common/AccountModal';
import { HomePage } from './components/home/HomePage';
import { VideoCompressor } from './components/tools/VideoCompressor';
import { ImageCompressor } from './components/tools/ImageCompressor';
import { ImageEditor } from './components/tools/ImageEditor';
import { VideoDownloader } from './components/tools/VideoDownloader';
import { YouTubeDownloader } from './components/tools/YouTubeDownloader';
import { MediaConverter } from './components/tools/MediaConverter';
import { SocialResizer } from './components/tools/SocialResizer';
import { AiImageStudio } from './components/tools/AiImageStudio';
import { AiImageEditor } from './components/tools/AiImageEditor';
import { AiVideoCreator } from './components/tools/AiVideoCreator';
import { BackgroundRemover } from './components/tools/BackgroundRemover';
import { AiWriterAudioStudio } from './components/tools/AiWriterAudioStudio';
import { AllToolsPage } from './components/pages/AllToolsPage';
import { ProjectsPage } from './components/pages/ProjectsPage';
import { PricingPage } from './components/pages/PricingPage';
import { FAQPage } from './components/pages/FAQPage';
import { AboutPage } from './components/pages/AboutPage';
import { ContactPage } from './components/pages/ContactPage';
import { AuthPage } from './components/pages/AuthPage';
import { LegalPages } from './components/pages/LegalPages';
import { AdminDashboard } from './components/pages/AdminDashboard';
import { ToolRecentJobs } from './components/common/ToolRecentJobs';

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
  'youtube-downloader',
  'converter',
  'media-converter',
  'social-resizer',
]);

const PROTECTED_ROUTE_IDS = new Set([
  ...TOOL_PAGE_IDS,
  'projects',
]);

const MainRouter: React.FC = () => {
  const { activeTool, user } = useApp();

  if (activeTool === 'admin') {
    return (
      <div className="min-h-screen w-full overflow-x-hidden flex flex-col bg-[#080B16] text-[#F8FAFC] font-[Poppins,sans-serif] selection:bg-[#8B5CF6]/30 selection:text-[#22D3EE]">
        <main className="flex-1 w-full">
          <AdminDashboard />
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
          <AuthPage />
        ) : (
          <>
            {activeTool === 'home' && <HomePage />}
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
            {activeTool === 'youtube-downloader' && <YouTubeDownloader />}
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
          </>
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
      <AccountModal />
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
