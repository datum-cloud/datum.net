/// <reference types="astro/client" />

declare module '@alpinejs/collapse';

interface Window {
  Alpine: import('alpinejs').Alpine;
  rybbit?: {
    event: (name: string) => void;
    identify: (userId: string, traits?: Record<string, unknown>) => void;
    clearUserId: () => void;
  };
  gtag?: (...args: unknown[]) => void;
  // Signed-in cloud-portal user, set by Nav.astro for the HelpScout Beacon prefill.
  __portalUser?: { name: string; email?: string };
  // The cloud portal's URL for this host, resolved by Nav.astro.
  __portalUrl?: string;
}

declare namespace App {
  interface Locals {
    starCount: () => string;
  }
}

declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: 'development' | 'production' | 'local';
    MODE: 'development' | 'production' | 'local';
    API_URL?: string;
    SMTP_HOST?: string;
    SMTP_PORT?: string;
    SMTP_USER?: string;
    SMTP_PASSWORD?: string;
    SMTP_FROM?: string;
  }
}

interface ImportMetaEnv {
  readonly API_URL?: string;
  readonly SMTP_HOST?: string;
  readonly SMTP_PORT?: string;
  readonly SMTP_USER?: string;
  readonly SMTP_PASSWORD?: string;
  readonly SMTP_FROM?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
