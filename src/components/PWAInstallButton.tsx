import { useEffect, useState, useCallback } from 'react';
import { Download, Share, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

// A-F18: the beforeinstallprompt listener lives ONLY in index.html — this
// component listens to the 'pwa-installable' custom event it dispatches, so
// there is a single capture point and no duplicate listener here.
// A-F20: iOS Safari never fires beforeinstallprompt, so iPhone users get a
// one-time "Share → Add to Home Screen" tip card instead (auto-shown once,
// re-openable from the Install button).

const IOS_TIP_SEEN_KEY = 'cp-ios-install-tip-seen';
const INSTALL_HINT_DISMISSED_KEY = 'cp-install-hint-dismissed';

const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) &&
  !(window as any).MSStream;

const PWAInstallButton = () => {
  const [canInstall, setCanInstall] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  const [showIosTip, setShowIosTip] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(
    () => localStorage.getItem(INSTALL_HINT_DISMISSED_KEY) === '1'
  );

  useEffect(() => {
    // Already installed as PWA (standalone mode)?
    const mq = window.matchMedia('(display-mode: standalone)');
    if (mq.matches || (navigator as any).standalone === true) {
      setIsInstalled(true);
      return;
    }

    if (isIOS()) {
      setIsIOSDevice(true);
      // One-time auto-show of the iOS tip card.
      if (!localStorage.getItem(IOS_TIP_SEEN_KEY)) {
        setShowIosTip(true);
      }
      return;
    }

    // Check if prompt was captured before this component mounted
    if ((window as any).__pwaInstallPrompt) {
      setCanInstall(true);
      return;
    }

    // Listen for the prompt event (fires once per browser session).
    // The only beforeinstallprompt listener is in index.html.
    const handler = () => {
      setCanInstall(true);
    };

    window.addEventListener('pwa-installable', handler);

    // Listen for app installed event
    const installedHandler = () => {
      setIsInstalled(true);
      setCanInstall(false);
    };
    window.addEventListener('appinstalled', installedHandler);

    return () => {
      window.removeEventListener('pwa-installable', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);

  const dismissIosTip = useCallback(() => {
    localStorage.setItem(IOS_TIP_SEEN_KEY, '1');
    setShowIosTip(false);
  }, []);

  const dismissHint = useCallback(() => {
    localStorage.setItem(INSTALL_HINT_DISMISSED_KEY, '1');
    setHintDismissed(true);
  }, []);

  const handleInstall = useCallback(async () => {
    // iOS has no install prompt — the button toggles the tip card.
    if (isIOSDevice) {
      setShowIosTip(v => !v);
      return;
    }
    const prompt = (window as any).__pwaInstallPrompt;
    if (!prompt) {
      // Fallback instruction for browsers that don't expose the prompt
      toast.info('To install: tap browser menu → "Add to Home Screen"', {
        duration: 5000,
      });
      return;
    }
    try {
      prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') {
        setCanInstall(false);
        setIsInstalled(true);
        (window as any).__pwaInstallPrompt = null;
        toast.success('Connect Pro installed! 🎉');
      }
    } catch {
      // prompt may have already been used
      setCanInstall(false);
    }
  }, [isIOSDevice]);

  // Hide if already installed as PWA
  if (isInstalled) return null;
  // On non-iOS browsers with no install prompt available, there is nothing
  // to show — the button appears as soon as the prompt is captured.
  if (!canInstall && !isIOSDevice) return null;

  return (
    <div className="relative flex items-center gap-1.5">
      <Button
        size="sm"
        variant="outline"
        onClick={handleInstall}
        className="flex items-center gap-1.5 text-xs h-8 border-blue-200 text-blue-600 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-400 dark:hover:bg-blue-950/30"
        title={isIOSDevice ? 'How to install Connect Pro on iPhone' : 'Install Connect Pro as an app'}
      >
        {isIOSDevice ? <Share className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">Install</span>
      </Button>

      {/* A-F18: subtle persistent install hint while the app is installable.
          Hidden on small screens so the header does not crowd (A-F33);
          dismissible, and it never reappears once dismissed. */}
      {canInstall && !hintDismissed && (
        <span className="hidden lg:flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
          Install as app
          <button
            onClick={dismissHint}
            aria-label="Dismiss install hint"
            className="rounded-full p-0.5 hover:bg-blue-100 dark:hover:bg-blue-900"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      )}

      {/* A-F20: one-time iOS "Add to Home Screen" tip card. */}
      {isIOSDevice && showIosTip && (
        <div className="absolute right-0 top-10 z-50 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-bold dark:text-white">Install Connect Pro</p>
            <button
              onClick={dismissIosTip}
              aria-label="Close install tip"
              className="rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            <li className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">1</span>
              Tap the <Share className="h-3.5 w-3.5 inline" /> <strong>Share</strong> button in Safari
            </li>
            <li className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">2</span>
              Scroll down and tap <strong>“Add to Home Screen”</strong>
            </li>
            <li className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-[11px] font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">3</span>
              Tap <strong>Add</strong> — the app icon appears on your home screen
            </li>
          </ol>
          <Button size="sm" className="mt-3 w-full" onClick={dismissIosTip}>
            Got it
          </Button>
        </div>
      )}
    </div>
  );
};

export default PWAInstallButton;
