import { join } from 'node:path';
import { writeFileSync, mkdirSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import type { StorageAdapter } from '../storage/types.js';
import type { CmsConfig } from '../schema/types.js';
import { resolveSite } from './resolve.js';
import { renderSite } from './render.js';
import { writeOutput, assertInside } from './output.js';
import { generateSitemap } from './sitemap.js';
import { applyAutolinks } from './autolink.js';
import { generateLlmsTxt, generateLlmsFullTxt, generateMarkdownPages } from './llms.js';
import { generateAiPlugin } from './ai-plugin.js';
import { generateRobotsTxt } from './robots.js';
import { generateRssFeed } from './rss.js';
import { generateFormPage, generateFormHtml } from './forms.js';

function getAllHtmlFiles(dir: string): string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...getAllHtmlFiles(full));
    else if (entry.name.endsWith('.html')) results.push(full);
  }
  return results;
}

export interface BuildOptions {
  outDir?: string;
  /** Include draft documents in the build output. Defaults to false. Also reads INCLUDE_DRAFTS env var. */
  includeDrafts?: boolean;
}

export interface BuildResult {
  pages: number;
  outDir: string;
  duration: number;
}

export async function runBuild(
  config: CmsConfig,
  storage: StorageAdapter,
  options: BuildOptions = {},
): Promise<BuildResult> {
  const start = Date.now();
  const outDir = options.outDir ?? config.build?.outDir ?? 'dist';
  const includeDrafts = options.includeDrafts ?? process.env.INCLUDE_DRAFTS === 'true';

  // Phase 1: Resolve
  const context = await resolveSite(config, storage, { includeDrafts });

  // Phase 2: Render
  const pages = await renderSite(context);

  // Phase 3: Output
  writeOutput(pages, { outDir });

  // Phase 4: Sitemap
  const baseUrl = config.build?.baseUrl ?? 'https://example.com';
  const sitemap = generateSitemap(context, baseUrl);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'sitemap.xml'), sitemap, 'utf-8');

  // Phase 5: Autolinks — post-process all HTML files
  if (config.autolinks && config.autolinks.length > 0) {
    const htmlFiles = readdirSync(outDir)
      .filter(f => f.endsWith('.html'))
      .map(f => join(outDir, f));
    for (const file of htmlFiles) {
      const original = readFileSync(file, 'utf-8');
      const linked = applyAutolinks(original, config.autolinks);
      if (linked !== original) writeFileSync(file, linked, 'utf-8');
    }
  }

  // Phase 6: AI access files — llms.txt + .well-known/ai-plugin.json
  const llmsTxt = generateLlmsTxt(context, baseUrl);
  writeFileSync(join(outDir, 'llms.txt'), llmsTxt, 'utf-8');

  const wellKnownDir = join(outDir, '.well-known');
  if (!existsSync(wellKnownDir)) mkdirSync(wellKnownDir, { recursive: true });
  writeFileSync(join(wellKnownDir, 'ai-plugin.json'), generateAiPlugin(context, baseUrl), 'utf-8');

  // Phase 7: llms-full.txt + per-page .md files
  const llmsFullTxt = generateLlmsFullTxt(context, baseUrl);
  writeFileSync(join(outDir, 'llms-full.txt'), llmsFullTxt, 'utf-8');

  const mdPages = generateMarkdownPages(context, baseUrl);
  for (const pg of mdPages) {
    const mdPath = join(outDir, pg.path);
    assertInside(outDir, mdPath);
    const mdDir = mdPath.substring(0, mdPath.lastIndexOf('/'));
    if (!existsSync(mdDir)) mkdirSync(mdDir, { recursive: true });
    writeFileSync(mdPath, pg.content, 'utf-8');
  }

  // Phase 8: robots.txt — AI-optimized crawler rules
  const robotsTxt = generateRobotsTxt(config.build?.robots ?? {}, baseUrl);
  writeFileSync(join(outDir, 'robots.txt'), robotsTxt, 'utf-8');

  // Phase 9: RSS feed
  const rssFeed = generateRssFeed(context, baseUrl, config.build?.rss);
  writeFileSync(join(outDir, 'feed.xml'), rssFeed, 'utf-8');

  // Phase 10: Forms — generate standalone pages + expand {{form:name}} shortcodes
  const adminUrl = process.env.CMS_ADMIN_URL || `http://localhost:${process.env.PORT || 3010}`;
  if (config.forms && config.forms.length > 0) {
    const siteTitle = config.build?.siteName ?? undefined;
    for (const form of config.forms) {
      const formDir = join(outDir, 'forms', form.name);
      if (!existsSync(formDir)) mkdirSync(formDir, { recursive: true });
      const html = generateFormPage(form, adminUrl, siteTitle);
      writeFileSync(join(formDir, 'index.html'), html, 'utf-8');
    }
  }

  // Phase 10b: Expand {{form:name}} shortcodes in all HTML files
  if (config.forms && config.forms.length > 0) {
    const formMap = new Map(config.forms.map(f => [f.name, f]));
    const htmlFiles = getAllHtmlFiles(outDir);
    for (const file of htmlFiles) {
      let content = readFileSync(file, 'utf-8');
      const replaced = content.replace(/\{\{form:(\w[\w-]*)\}\}/g, (_match, name) => {
        const form = formMap.get(name);
        if (!form) return `<!-- form "${name}" not found -->`;
        return generateFormHtml(form, adminUrl);
      });
      if (replaced !== content) writeFileSync(file, replaced, 'utf-8');
    }
  }

  return {
    pages: pages.length,
    outDir,
    duration: Date.now() - start,
  };
}
