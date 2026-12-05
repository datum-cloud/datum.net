// src/libs/cache/drivers/file.ts
/**
 * Filesystem cache driver: one `<key>.json` payload per key, a sibling `<key>.expires` with the
 * absolute expiry (ms) and `<key>.tags` with its tags (so `deleteByTag` survives restarts).
 * An empty or unreadable payload clears the entry. Keys are joined into paths as-is: callers
 * must only build keys from safe segments (see ../slug.ts).
 *
 * Same on-disk format as the former `@datum-cloud/strapi-revalidate` driver, so existing
 * `.cache` directories keep working.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CacheDriver, CacheSetOptions } from '../types';

const PAYLOAD_EXT = '.json';
const EXPIRES_EXT = '.expires';
const TAGS_EXT = '.tags';

const isErrno = (err: unknown, code: string) =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code;

export class FileCacheDriver implements CacheDriver {
  private readonly dir: string;

  constructor(options: { dir: string }) {
    this.dir = options.dir;
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const data = await fs.readFile(this.payloadPath(key), 'utf-8');
      if (!data.trim()) {
        console.warn(`Cache file for key "${key}" is empty, clearing cache`);
        await this.delete(key);
        return null;
      }
      let expiresAt: number | null = null;
      try {
        expiresAt = JSON.parse(await fs.readFile(this.expiresPath(key), 'utf-8'));
      } catch {
        // No expires file: no expiry.
      }
      if (expiresAt !== null && Date.now() > expiresAt) {
        await this.delete(key);
        return null;
      }
      return JSON.parse(data) as T;
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return null;
      console.warn(`Failed to read cache file for key "${key}":`, err);
      await this.delete(key);
      return null;
    }
  }

  async set<T>(key: string, data: T, options: CacheSetOptions = {}): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.payloadPath(key), JSON.stringify(data), 'utf-8');
    if (typeof options.ttl === 'number' && options.ttl > 0) {
      const expiresAt = Date.now() + options.ttl * 1000;
      await fs.writeFile(this.expiresPath(key), JSON.stringify(expiresAt), 'utf-8');
    } else {
      await this.silentUnlink(this.expiresPath(key));
    }
    if (options.tags && options.tags.length > 0) {
      await fs.writeFile(this.tagsPath(key), JSON.stringify(options.tags), 'utf-8');
    } else {
      await this.silentUnlink(this.tagsPath(key));
    }
  }

  async delete(key: string): Promise<void> {
    await Promise.all([
      this.silentUnlink(this.payloadPath(key)),
      this.silentUnlink(this.expiresPath(key)),
      this.silentUnlink(this.tagsPath(key)),
    ]);
  }

  async deleteByTag(tag: string): Promise<void> {
    const keys = await this.keys();
    await Promise.all(
      keys.map(async (key) => {
        if ((await this.readTags(key)).includes(tag)) await this.delete(key);
      })
    );
  }

  async clear(): Promise<void> {
    try {
      const files = await fs.readdir(this.dir);
      await Promise.all(files.map((file) => this.silentUnlink(path.join(this.dir, file))));
    } catch (err) {
      if (!isErrno(err, 'ENOENT')) throw err;
    }
  }

  async keys(prefix?: string): Promise<string[]> {
    try {
      const keys = (await fs.readdir(this.dir))
        .filter((file) => file.endsWith(PAYLOAD_EXT))
        .map((file) => path.basename(file, PAYLOAD_EXT));
      return prefix ? keys.filter((k) => k.startsWith(prefix)) : keys;
    } catch (err) {
      if (isErrno(err, 'ENOENT')) return [];
      throw err;
    }
  }

  private payloadPath(key: string) {
    return path.join(this.dir, `${key}${PAYLOAD_EXT}`);
  }

  private expiresPath(key: string) {
    return path.join(this.dir, `${key}${EXPIRES_EXT}`);
  }

  private tagsPath(key: string) {
    return path.join(this.dir, `${key}${TAGS_EXT}`);
  }

  private async readTags(key: string): Promise<string[]> {
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(this.tagsPath(key), 'utf-8'));
      return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
    } catch {
      return [];
    }
  }

  private async silentUnlink(filePath: string) {
    try {
      await fs.unlink(filePath);
    } catch {
      // ENOENT and similar: ignore.
    }
  }
}
