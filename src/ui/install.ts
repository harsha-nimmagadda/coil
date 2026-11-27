/** PWA install button support (captures beforeinstallprompt). */
export function isStandalone(): boolean {
  try {
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
    return ['standalone', 'fullscreen', 'minimal-ui'].some((m) => window.matchMedia(`(display-mode: ${m})`).matches);
  } catch {
    return false;
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export class Installer {
  private ev: BeforeInstallPromptEvent | null = null;
  private installed = false;
  onChange: (() => void) | null = null;

  constructor() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.ev = e as BeforeInstallPromptEvent;
      this.onChange?.();
    });
    window.addEventListener('appinstalled', () => {
      this.installed = true;
      this.ev = null;
      this.onChange?.();
    });
  }

  get canInstall(): boolean {
    return !!this.ev && !this.installed && !isStandalone();
  }

  async prompt(): Promise<void> {
    const e = this.ev;
    if (!e) return;
    this.ev = null;
    try {
      await e.prompt();
      if ((await e.userChoice).outcome === 'accepted') this.installed = true;
    } catch {
      /* dismissed */
    }
    this.onChange?.();
  }
}
