import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { deleteCookie, getCookie } from 'hono/cookie'
import { config } from '../config.ts'
import { isMod, type C } from '../lib/http.ts'
import { avatar, html, icon, cloth } from './ui.ts'

/** Content hash in each address, so files can be cached for good and still update at once. */
const hashed = (name: string) => `/s/${name}?v=${createHash('sha256').update(readFileSync(new URL(`../../public/${name}`, import.meta.url))).digest('hex').slice(0, 10)}`
const css = hashed('app.css'), js = hashed('app.js')
export const assets = [css, js, '/s/icons.svg']

type Section = 'home' | 'people' | 'work' | 'community' | 'chat' | ''
type Page = { title: string; section?: Section; at?: string; description?: string; cls?: string; status?: number; bare?: boolean }

const TABS: [Section, string, string, string][] = [
  ['home', '/', 'home', 'Home'],
  ['people', '/people', 'people', 'People'],
  ['work', '/opportunities', 'work', 'Work'],
  ['community', '/events', 'hut', 'Community'],
  ['chat', '/messages', 'chat', 'Messages'],
]
const SIDE: [string, [string, string][]][] = [
  ['', [['/', 'Home'], ['/messages', 'Messages'], ['/notifications', 'Notifications']]],
  ['People', [['/people', 'Find people'], ['/people/connections', 'Family & connections'], ['/mentors', 'Mentors']]],
  ['Work', [['/opportunities', 'Jobs & scholarships'], ['/businesses', 'Businesses']]],
  ['Community', [['/events', 'Events'], ['/fundraisers', 'Local projects'], ['/groups', 'Groups'], ['/memorials', 'Memorials']]],
]

export function page(c: C, p: Page, body: any) {
  const u = c.get('user')
  const badge = c.get('badges') ?? { chat: 0, alerts: 0 }
  const flash = getCookie(c, 'flash')
  if (flash) deleteCookie(c, 'flash', { path: '/' })
  const title = p.title === config.appName ? p.title : `${p.title} · ${config.appName}`
  const count = (n: number, key: string) => html`<span class="badge" data-badge="${key}" ${n ? '' : 'hidden'}>${n > 99 ? '99+' : n}</span>`
  c.status((p.status ?? 200) as any)
  return c.html(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1e2a66"><meta name="description" content="${p.description ?? 'Family news, work, events and local projects for Liberians at home and abroad.'}">
<meta property="og:title" content="${p.title}"><meta property="og:site_name" content="${config.appName}">${p.description ? html`<meta property="og:description" content="${p.description}">` : ''}
<link rel="stylesheet" href="${css}"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/s/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/s/icon-192.png">
<script src="${js}" defer></script></head>
<body class="${p.cls ?? ''} ${u ? 'in' : 'out'}" data-user="${u?.id ?? ''}">
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="top-in"><a class="brand" href="/">${config.appName}</a>
${u ? html`<a class="top-btn" href="/search" aria-label="Search">${icon('search')}</a><a class="top-btn" href="/notifications" aria-label="Notifications">${icon('bell')}${count(badge.alerts, 'alerts')}</a><a class="top-btn" href="/menu" aria-label="Your profile and settings">${avatar(u as any, 'sm')}</a>`
    : html`<a class="btn quiet" href="/login">Log in</a>`}</div>${cloth(u?.county ?? '')}</header>
<p class="offline" id="offline" role="status" hidden></p>
<div class="shell">${u ? html`<nav class="side" aria-label="All sections">${SIDE.map(([h, links]) => html`${h ? html`<h2>${h}</h2>` : ''}<ul>${links.map(([href, l]) =>
      html`<li><a href="${href}" ${p.at === href ? html`aria-current="page"` : ''}>${l}</a></li>`)}</ul>`)}${isMod(u) ? html`<h2>Team</h2><ul><li><a href="/mod" ${p.at === '/mod' ? html`aria-current="page"` : ''}>Moderation</a></li></ul>` : ''}</nav>` : ''}
<main id="main">${flash ? html`<p class="notice good" role="status">${flash}</p>` : ''}${body}</main></div>
${u && !p.bare ? html`<nav class="tabbar" aria-label="Main">${TABS.map(([key, href, ic, label]) => html`<a href="${href}" ${p.section === key ? html`aria-current="page"` : ''}>${icon(ic)}<span>${label}</span>${key === 'chat' ? count(badge.chat, 'chat') : ''}</a>`)}</nav>` : ''}
${u ? '' : html`<footer class="foot"><a href="/events">Events</a><a href="/opportunities">Jobs & scholarships</a><a href="/businesses">Businesses</a><a href="/fundraisers">Local projects</a><a href="/rules">Community rules</a><a href="/privacy">Privacy</a></footer>`}
</body></html>`)
}
