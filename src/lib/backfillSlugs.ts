import type { Core } from '@strapi/strapi';
import slugify from '@sindresorhus/slugify';

// Uzupełnia brakujące slugi przepisów i artykułów (adresy stron na landingu,
// SPEC-landing-seo-tresci.md, faza 1). Działa przy starcie Strapi i dotyka WYŁĄCZNIE
// wierszy z pustym slugiem, więc po pierwszym przebiegu jest no-opem.
//
// Celowo przez strapi.db.query, a nie Document Service: zapis przez documents()
// odpalałby middleware z src/index.ts, które przelicza kcal i makro przepisu ze
// składników (mogłoby po cichu zmienić wartości) i synchronizuje Firestore. Tu zmienia
// się tylko kolumna slug, w szkicu i wersji opublikowanej jednocześnie.
//
// Slug liczony jak w panelu Strapi (@sindresorhus/slugify w tej samej wersji, kolizje
// z sufiksem -1, -2), kolejność: id szkicu rosnąco (starszy wpis dostaje slug bez sufiksu).

const TARGETS = [
  { uid: 'api::recipe.recipe', field: 'name' },
  { uid: 'api::article.article', field: 'title' },
] as const;

type Row = { id: number; documentId: string; publishedAt: string | null; slug: string | null } & Record<string, unknown>;

export async function backfillSlugs(strapi: Core.Strapi) {
  for (const { uid, field } of TARGETS) {
    try {
      const rows = (await strapi.db.query(uid).findMany({
        select: ['id', 'documentId', 'publishedAt', 'slug', field],
        orderBy: { id: 'asc' },
      })) as Row[];

      const used = new Set(rows.map((r) => r.slug).filter(Boolean) as string[]);
      const done = new Set(rows.filter((r) => r.slug).map((r) => r.documentId));

      // Jeden slug na dokument, liczony ze szkicu (w Strapi 5 wersja robocza istnieje zawsze,
      // wersja opublikowana dostaje ten sam slug przez updateMany po documentId).
      const pending = new Map<string, string>();
      for (const draft of rows.filter((r) => r.publishedAt === null)) {
        if (done.has(draft.documentId) || pending.has(draft.documentId)) continue;
        const base = slugify(String(draft[field] ?? '').trim() || uid.split('.').pop()!);
        let slug = base;
        for (let i = 1; used.has(slug); i++) slug = `${base}-${i}`;
        used.add(slug);
        pending.set(draft.documentId, slug);
      }

      if (pending.size === 0) continue;
      for (const [documentId, slug] of pending) {
        await strapi.db.query(uid).updateMany({ where: { documentId, slug: null }, data: { slug } });
      }
      console.log(`[SLUG BACKFILL] ${uid}: uzupełniono ${pending.size} dokumentów`);
    } catch (err: any) {
      console.error(`[SLUG BACKFILL ERROR] ${uid}:`, err.message);
    }
  }
}
