// Browser side of voting and sending feedback, through the cloud portal's
// /api/website/feedback* routes as the signed-in visitor (milo-os/feedback
// docs/website.md). The session comes from Nav.astro: window.__portalUser and the
// 'portal-user:signed-in' event. Signed-out visitors get the login modal; what they were
// doing (a vote, a draft) is kept in sessionStorage and finished when they come back.
import {
  describeFailure,
  isSendable,
  loginUrl,
  voteMethod,
  votePath,
  VOTES_SYNC_EVENT,
  WEBSITE_HEADER,
} from '@libs/feedbackPortal';

const PENDING_VOTE_KEY = 'feedback:pending-vote';
const DRAFT_KEY = 'feedback:draft';
const LAST_PROVIDER_KEY = 'feedback:last-provider';
const TOAST_MS = 6000;
const SIMILAR_DELAY_MS = 400;

type LoginMode = 'vote' | 'feedback';

const LOGIN_COPY: Record<LoginMode, { title: string; lead: string }> = {
  vote: { title: 'Log in to upvote', lead: 'You need to login to submit a vote' },
  feedback: { title: 'Log in to send feedback', lead: 'You need to login to send feedback' },
};

const session = {
  get signedIn(): boolean {
    return Boolean(window.__portalUser);
  },
};

function portalUrl(): string | null {
  return window.__portalUrl ?? null;
}

async function callPortal(
  path: string,
  init: RequestInit = {}
): Promise<{ ok: boolean; status: number; body: Record<string, unknown>; retryAfter?: number }> {
  const portal = portalUrl();
  if (!portal) return { ok: false, status: 503, body: { error: 'feedback_unavailable' } };
  try {
    const res = await fetch(new URL(path, portal), {
      ...init,
      credentials: 'include',
      headers: { Accept: 'application/json', ...WEBSITE_HEADER, ...init.headers },
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const retryAfter = Number(res.headers.get('Retry-After')) || undefined;
    return { ok: res.ok, status: res.status, body, retryAfter };
  } catch {
    return { ok: false, status: 503, body: { error: 'upstream_unavailable' } };
  }
}

function readStorage(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null, store: Storage = sessionStorage): void {
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    // Storage can be off (private mode); the visitor just redoes the step.
  }
}

export function initFeedbackClient(root: HTMLElement): void {
  if (root.dataset.ready === 'true') return;
  root.dataset.ready = 'true';

  const emailUpdates = root.dataset.emailUpdates === 'true';
  const voted = new Set<string>();
  const busy = new Set<string>();

  // ---- toast ----
  const toast = root.querySelector<HTMLElement>('[data-feedback-toast]')!;
  const toastTitle = toast.querySelector<HTMLElement>('[data-toast-title]')!;
  const toastBody = toast.querySelector<HTMLElement>('[data-toast-body]')!;
  let toastTimer: number | undefined;
  const showToast = (title: string, body = '', tone: 'success' | 'error' = 'success') => {
    toastTitle.textContent = title;
    toastBody.textContent = body;
    toast.dataset.tone = tone;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.hidden = true), TOAST_MS);
  };
  toast.querySelector('[data-toast-close]')?.addEventListener('click', () => {
    toast.hidden = true;
  });

  // ---- login modal ----
  const dialog = root.querySelector<HTMLDialogElement>('[data-feedback-login]')!;
  const openLogin = (mode: LoginMode) => {
    const portal = portalUrl();
    if (!portal) {
      showToast('Sign-in is unavailable right now.', 'Please try again later.', 'error');
      return;
    }
    dialog.querySelector('[data-login-title]')!.textContent = LOGIN_COPY[mode].title;
    dialog.querySelector('[data-login-lead]')!.textContent = LOGIN_COPY[mode].lead;
    const href = loginUrl(portal, location.href);
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_PROVIDER_KEY);
    } catch {
      // ignore
    }
    dialog.querySelectorAll<HTMLAnchorElement>('[data-login-provider]').forEach((link) => {
      link.href = href;
      const badge = link.querySelector<HTMLElement>('[data-login-last]');
      if (badge) badge.hidden = link.dataset.loginProvider !== last;
    });
    dialog.showModal();
  };
  dialog.querySelector('[data-login-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
    const provider = (event.target as Element).closest<HTMLElement>('[data-login-provider]');
    if (provider?.dataset.loginProvider && provider.dataset.loginProvider !== 'signup') {
      writeStorage(LAST_PROVIDER_KEY, provider.dataset.loginProvider, localStorage);
    }
  });
  dialog.addEventListener('close', () => {
    // Closed without signing in: forget the vote they started.
    writeStorage(PENDING_VOTE_KEY, null);
  });

  // ---- votes ----
  const buttonsFor = (name: string) =>
    document.querySelectorAll<HTMLButtonElement>(`[data-feedback-vote="${CSS.escape(name)}"]`);

  const paint = () => {
    document.querySelectorAll<HTMLButtonElement>('[data-feedback-vote]').forEach((button) => {
      const name = button.dataset.feedbackVote ?? '';
      button.setAttribute('aria-pressed', String(voted.has(name)));
      button.disabled = busy.has(name);
    });
  };

  const shiftCount = (name: string, delta: number) => {
    buttonsFor(name).forEach((button) => {
      const count = button.querySelector<HTMLElement>('[data-feedback-vote-count]');
      if (count) count.textContent = String(Math.max(0, Number(count.textContent) + delta));
    });
  };

  const vote = async (name: string, want: boolean) => {
    if (busy.has(name)) return;
    // The count the service shows lags a vote, so move it now and mark the post.
    busy.add(name);
    if (want) voted.add(name);
    else voted.delete(name);
    shiftCount(name, want ? 1 : -1);
    paint();

    const result = await callPortal(votePath(name), { method: voteMethod(want) });
    busy.delete(name);
    if (result.ok) {
      paint();
      if (want) {
        showToast(
          'Upvote captured',
          emailUpdates ? 'We’ll update you with progress as work develops.' : ''
        );
      }
      return;
    }

    if (want) voted.delete(name);
    else voted.add(name);
    shiftCount(name, want ? -1 : 1);
    paint();
    const outcome = describeFailure(
      result.status,
      typeof result.body.error === 'string' ? result.body.error : undefined,
      result.retryAfter
    );
    if (outcome.login) {
      writeStorage(PENDING_VOTE_KEY, name);
      openLogin('vote');
    } else {
      showToast('Your vote didn’t go through', outcome.message, 'error');
    }
  };

  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>(
      '[data-feedback-vote]'
    );
    if (!button?.dataset.feedbackVote) return;
    event.preventDefault();
    const name = button.dataset.feedbackVote;
    if (!session.signedIn) {
      writeStorage(PENDING_VOTE_KEY, name);
      openLogin('vote');
      return;
    }
    void vote(name, !voted.has(name));
  });
  document.addEventListener(VOTES_SYNC_EVENT, paint);

  const onSignedIn = async () => {
    const me = await callPortal('/api/website/feedback/me');
    if (me.ok && Array.isArray(me.body.votes)) {
      me.body.votes.forEach((name) => typeof name === 'string' && voted.add(name));
      paint();
    }
    // Back from signing in to vote: finish that vote.
    const pending = readStorage(PENDING_VOTE_KEY);
    writeStorage(PENDING_VOTE_KEY, null);
    // The post may not be in the list they return to (a filter, the drawer), so don't
    // require its button to be on the page.
    if (pending && !voted.has(pending)) {
      void vote(pending, true);
    }
  };
  if (session.signedIn) void onSignedIn();
  else window.addEventListener('portal-user:signed-in', () => void onSignedIn(), { once: true });

  // ---- feedback form (Feedback page only) ----
  const form = document.querySelector<HTMLFormElement>('[data-feedback-form]');
  if (form) initForm(form, { openLogin, emailUpdates });
}

interface FormDeps {
  openLogin: (mode: LoginMode) => void;
  emailUpdates: boolean;
}

function initForm(form: HTMLFormElement, { openLogin, emailUpdates }: FormDeps): void {
  const input = form.querySelector<HTMLTextAreaElement>('[data-feedback-body]')!;
  const submit = form.querySelector<HTMLButtonElement>('[data-feedback-submit]')!;
  const status = form.querySelector<HTMLElement>('[data-feedback-status]')!;
  const list = document.querySelector<HTMLElement>('[data-feedback-list]');
  const heading = list?.querySelector<HTMLElement>('[data-feedback-list-heading]');
  const items = list?.querySelector<HTMLElement>('[data-feedback-list-items]');
  const original = { heading: heading?.textContent ?? '', items: items?.innerHTML ?? '' };
  let similarTimer: number | undefined;
  let similarRequest: AbortController | undefined;

  const setStatus = (text: string, tone: 'info' | 'error' = 'info') => {
    status.textContent = text;
    status.dataset.tone = tone;
  };

  const restoreList = () => {
    similarRequest?.abort();
    if (!list || !heading || !items) return;
    heading.textContent = original.heading;
    items.innerHTML = original.items;
    list.removeAttribute('data-similar');
    document.dispatchEvent(new Event(VOTES_SYNC_EVENT));
  };

  // "Similar feedback": what others asked that looks like what's being typed.
  const showSimilar = async (text: string) => {
    if (!list || !heading || !items) return;
    similarRequest?.abort();
    const controller = new AbortController();
    similarRequest = controller;
    try {
      const res = await fetch(`/feedback/similar-fragment?q=${encodeURIComponent(text)}`, {
        signal: controller.signal,
      });
      const html = res.ok ? (await res.text()).trim() : '';
      if (controller.signal.aborted) return;
      if (!html) {
        restoreList();
        return;
      }
      heading.textContent = 'Similar feedback';
      items.innerHTML = html;
      list.setAttribute('data-similar', '');
      document.dispatchEvent(new Event(VOTES_SYNC_EVENT));
    } catch {
      // Aborted or offline: the list just stays as it is.
    }
  };

  const onInput = () => {
    const text = input.value;
    submit.disabled = !isSendable(text);
    setStatus('');
    window.clearTimeout(similarTimer);
    if (!text.trim()) {
      restoreList();
      return;
    }
    similarTimer = window.setTimeout(() => void showSimilar(text), SIMILAR_DELAY_MS);
  };
  input.addEventListener('input', onInput);

  form.addEventListener('reset', () => {
    window.setTimeout(() => {
      submit.disabled = true;
      setStatus('');
      restoreList();
    });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = input.value.trim();
    if (!isSendable(body)) return;
    if (!window.__portalUser) {
      // Keep what they wrote across the sign-in round trip.
      writeStorage(DRAFT_KEY, body);
      openLogin('feedback');
      return;
    }
    submit.disabled = true;
    setStatus('Sending…');
    const result = await callPortal('/api/website/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body, pageUrl: location.href }),
    });
    if (result.ok) {
      form.reset();
      // reset clears the status on the next tick, so set the thanks after it.
      window.setTimeout(() =>
        setStatus(
          emailUpdates
            ? 'Thanks, we’ve got it. We’ll email you when it moves.'
            : 'Thanks, we’ve got it. Our team will review it.'
        )
      );
      return;
    }
    submit.disabled = !isSendable(input.value);
    const outcome = describeFailure(
      result.status,
      typeof result.body.error === 'string' ? result.body.error : undefined,
      result.retryAfter
    );
    if (outcome.login) {
      writeStorage(DRAFT_KEY, body);
      openLogin('feedback');
    } else {
      setStatus(outcome.message, 'error');
    }
  });

  // Back from signing in to send feedback: put the draft back for them to send.
  const draft = readStorage(DRAFT_KEY);
  if (draft) {
    writeStorage(DRAFT_KEY, null);
    input.value = draft;
    onInput();
  }
}
