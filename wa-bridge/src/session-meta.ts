import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface SessionMeta {
  phoneNumber?: string;
  pushName?: string;
  linkedAt?: string;
}

/**
 * Human-readable metadata stored next to the Baileys credentials. The actual
 * credentials are written by useMultiFileAuthState; this file lets a restart
 * remember the linked number, push name and pairing date.
 */
export class SessionMetaStore {
  private readonly filePath: string;

  constructor(private readonly authDir: string) {
    this.filePath = path.join(authDir, "session-meta.json");
  }

  async read(): Promise<SessionMeta> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        phoneNumber: typeof parsed.phoneNumber === "string" ? parsed.phoneNumber : undefined,
        pushName: typeof parsed.pushName === "string" ? parsed.pushName : undefined,
        linkedAt: typeof parsed.linkedAt === "string" ? parsed.linkedAt : undefined,
      };
    } catch {
      return {};
    }
  }

  async write(meta: SessionMeta): Promise<void> {
    await mkdir(this.authDir, { recursive: true });
    const temporary = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(
      temporary,
      JSON.stringify(
        {
          phoneNumber: meta.phoneNumber ?? null,
          pushName: meta.pushName ?? null,
          linkedAt: meta.linkedAt ?? null,
        },
        null,
        2,
      ),
      "utf8",
    );
    await rename(temporary, this.filePath);
  }

  async clear(): Promise<void> {
    await rm(this.filePath, { force: true });
  }
}

export async function authDirectoryHasRegisteredCreds(authDir: string): Promise<boolean> {
  try {
    const raw = await readFile(path.join(authDir, "creds.json"), "utf8");
    const parsed = JSON.parse(raw) as { registered?: boolean };
    return parsed.registered === true;
  } catch {
    return false;
  }
}

/**
 * Remove every entry inside the auth directory without deleting the directory
 * itself. This is safe when the directory is a mounted persistent volume.
 */
export async function clearAuthDirectory(authDir: string): Promise<void> {
  await mkdir(authDir, { recursive: true });
  const entries = await readdir(authDir, { withFileTypes: true });
  await Promise.all(
    entries.map((entry) =>
      rm(path.join(authDir, entry.name), { recursive: true, force: true }),
    ),
  );
}
