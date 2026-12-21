/**
 * Type definitions for navigation data structure
 */

import type { SecondaryTabNavItem } from '@/src/types/common';

/** Matches `process.env.MODE`. Omit to show the item in every environment. */
export type NavMode = 'development' | 'staging' | 'production' | 'local';

export interface NavItem {
  text: string;
  desc?: string;
  href: string;
  icon?: string;
  image?: string;
  isExternal?: boolean;
  label?: string;
  mode?: NavMode;
}

export interface NavSection {
  title?: string;
  /** When set, the section header in mega-menus links to this URL (e.g. Platform pillars). */
  href?: string;
  isExternal?: boolean;
  isCardLayout?: boolean;
  items: NavItem[];
}

export interface NavMainItem {
  text: string;
  title?: string;
  desc?: string;
  href: string;
  isExternal?: boolean;
  /** When set, the item is omitted unless `process.env.MODE` matches. */
  mode?: NavMode;
  isMegaDropdown?: boolean;
  /** Visual theme for the dropdown panel. 'dark' renders the midnight-fjord mega-menu. */
  theme?: 'dark';
  /** Feature cards shown alongside the dropdown's section columns (e.g. Locations, Essentials). */
  asideCards?: NavItem[];
  children?: NavSection[];
  /** Adds a "Latest in Labs" column with the newest short (Developers). */
  latestLabs?: boolean;
  /** Row under the columns: a prompt, a link, and optionally a live status pill. */
  footer?: NavMenuFooter;
}

export interface NavMenuFooter {
  text?: string;
  link?: { text: string; href: string };
  /** Status page; the pill reads its state from Hyperping in the browser. */
  status?: { href: string };
}

export interface NavFooterSection {
  title: string;
  items: NavItem[];
}

export interface NavFooterCard {
  title: string;
  description: string;
  href: string;
  icon: string;
  isExternal?: boolean;
  mode?: NavMode;
}

export interface NavFooterDocsSection {
  title: string;
  items: NavItem[];
}

export interface NavData {
  productTabs: SecondaryTabNavItem[];
  main: NavMainItem[];
  right?: NavItem[];
  footerCards: NavFooterCard[];
  footer: NavFooterSection[];
  footerDocs: NavFooterDocsSection[];
  social: NavItem[];
  brand?: NavFooterSection[];
}
