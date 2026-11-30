// src/pages/api/recaptcha-site-key.ts
/**
 * Public reCAPTCHA v3 site key, read at runtime.
 *
 * Forms rendered into prerendered pages (e.g. the newsletter modal in the
 * footer) cannot read PUBLIC_RECAPTCHA_SITE_KEY at build time: the Docker
 * build has no secrets, so the key would be baked in empty. The site key is
 * public by design, so serving it here leaks nothing.
 */

export const prerender = false;

import type { APIRoute } from 'astro';

export const GET: APIRoute = () => {
  const siteKey =
    process.env.PUBLIC_RECAPTCHA_SITE_KEY || import.meta.env.PUBLIC_RECAPTCHA_SITE_KEY || '';

  return new Response(JSON.stringify({ siteKey }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=300',
    },
  });
};
