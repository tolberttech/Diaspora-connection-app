import { voiceInfo } from '../lib/voice.ts'
import { html } from 'hono/html'
import { all } from '../db.ts'
import { COUNTIES, COUNTRIES } from '../lib/places.ts'
import { kb, plural, slug } from '../lib/format.ts'
import { saveData, type C, type Form } from '../lib/http.ts'
import { randomId } from '../lib/auth.ts'
import { photoInfo } from '../lib/media.ts'
import type { Row } from '../db.ts'

export type H = ReturnType<typeof html> | '' | null | false
export { html }

export const icon = (name: string, cls = '') => html`<svg class="i ${cls}" aria-hidden="true"><use href="/s/icons.svg#${name}"/></svg>`

/** Initials over the woven strip of the person's county. Weighs nothing to load. */
export function avatar(u: { name: string; county?: string; photo_id?: string | null }, size: '' | 'sm' | 'lg' = '') {
  if (u.photo_id) return html`<img class="av ${size}" src="/media/${u.photo_id}${size === 'lg' ? '' : '?s=thumb'}" alt="" width="44" height="44" loading="lazy" decoding="async">`
  const initials = u.name.split(/\s+/).filter(Boolean).map((w) => [...w][0]).slice(0, 2).join('').toUpperCase()
  return html`<span class="av ${size}" aria-hidden="true">${initials}<span class="cloth ${u.county ? 'c-' + slug(u.county) : ''}"></span></span>`
}
export const cloth = (county = '') => html`<span class="cloth ${county ? 'c-' + slug(county) : ''}" aria-hidden="true"></span>`

/** A photo sized for the connection: a small version by default, or a tap-to-load button when saving data. */
export function photo(c: C, id: string | null | undefined, alt = 'Photo') {
  const m = id && photoInfo(id)
  if (!m) return ''
  const w = Math.min(480, m.width), h = Math.round((w * m.height) / m.width)
  if (saveData(c)) return html`<a class="photo-hold" href="/media/${id}" data-photo="/media/${id}?s=thumb" data-alt="${alt}" data-w="${w}" data-h="${h}">${icon('image')} Show photo <span class="meta">${kb(m.thumb_bytes)}</span></a>`
  return html`<a class="photo" href="/media/${id}"><img src="/media/${id}?s=thumb" alt="${alt}" width="${w}" height="${h}" loading="lazy" decoding="async"></a>`
}

/** Nothing downloads until someone presses play. */
export function voice(id: string | null | undefined) {
  const v = id && voiceInfo(id)
  if (!v) return ''
  return html`<div class="voice"><audio controls preload="none" src="/voice/${id}" aria-label="Voice note"></audio><span class="meta">Voice note · ${Math.floor(v.seconds / 60)}:${String(v.seconds % 60).padStart(2, '0')} · ${kb(v.bytes)}</span></div>`
}

const URL_RE = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/g
/** Plain text to HTML: escaped, with line breaks kept and links made tappable. */
export const prose = (s: string) =>
  html`<div class="prose">${s.split(URL_RE).map((part, i) => (i % 2 ? extLink(part, part.replace(/^https?:\/\/(www\.)?/, '')) : part))}</div>`
export const extLink = (href: string, label: any, cls = '') => html`<a href="${href}" class="${cls}" rel="nofollow ugc noopener noreferrer" target="_blank">${label}</a>`

/** Wraps a form with the security token and a one-time number that makes retries safe. */
export function form(c: C, action: string, body: any, { cls = '', upload = false, attrs = '' }: { cls?: string; upload?: boolean; attrs?: any } = {}) {
  return html`<form method="post" action="${action}" class="${cls}" ${upload ? html`enctype="multipart/form-data"` : ''} ${attrs}>
<input type="hidden" name="_csrf" value="${c.get('csrf')}"><input type="hidden" name="_once" value="${randomId(9)}">${body}</form>`
}
export const button = (label: any, cls = '', attrs: any = '') => html`<button class="btn ${cls}" ${attrs}>${label}</button>`
/** A form that is only a button. */
export const action = (c: C, url: string, label: any, cls = 'quiet', fields: Record<string, string> = {}, confirm = '') =>
  form(c, url, html`${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}${button(label, cls)}`,
    { cls: 'inline', attrs: confirm ? html`data-confirm="${confirm}"` : '' })

type FieldOpts = {
  hint?: any; type?: string; optional?: boolean; rows?: number; max?: number; auto?: string; mode?: string; placeholder?: string; draft?: string
}
function wrap(f: Form, name: string, label: string, control: any, o: FieldOpts) {
  const err = f.errors[name]
  return html`<div class="field ${err ? 'bad' : ''}"><label for="f-${name}">${label}${o.optional ? html` <span class="meta">optional</span>` : ''}</label>
${o.hint ? html`<p class="hint" id="h-${name}">${o.hint}</p>` : ''}${err ? html`<p class="err" id="e-${name}">${err}</p>` : ''}${control}</div>`
}
const described = (f: Form, name: string, o: FieldOpts) => {
  const ids = [o.hint && `h-${name}`, f.errors[name] && `e-${name}`].filter(Boolean).join(' ')
  return html`${ids ? html`aria-describedby="${ids}"` : ''} ${f.errors[name] ? html`aria-invalid="true"` : ''}`
}
export const input = (f: Form, name: string, label: string, o: FieldOpts = {}) =>
  wrap(f, name, label, html`<input id="f-${name}" name="${name}" type="${o.type ?? 'text'}" value="${o.type === 'password' ? '' : f.raw(name)}" ${o.optional ? '' : 'required'}
${o.max ? html`maxlength="${o.max}"` : ''} ${o.auto ? html`autocomplete="${o.auto}"` : ''} ${o.mode ? html`inputmode="${o.mode}"` : ''} ${o.placeholder ? html`placeholder="${o.placeholder}"` : ''} ${described(f, name, o)}>`, o)
export const area = (f: Form, name: string, label: string, o: FieldOpts = {}) =>
  wrap(f, name, label, html`<textarea id="f-${name}" name="${name}" rows="${o.rows ?? 5}" ${o.optional ? '' : 'required'} ${o.max ? html`maxlength="${o.max}"` : ''} ${o.placeholder ? html`placeholder="${o.placeholder}"` : ''} ${o.draft ? html`data-draft="${o.draft}"` : ''} ${described(f, name, o)}>
${f.raw(name)}</textarea>`, o)
export type Option = string | readonly [string, string]
export const options = (opts: readonly Option[], current: string) =>
  opts.map((o) => { const [v, l] = typeof o === 'string' ? [o, o] : o; return html`<option value="${v}" ${v === current ? 'selected' : ''}>${l}</option>` })
export const select = (f: Form, name: string, label: string, opts: readonly Option[], o: FieldOpts & { empty?: string } = {}) =>
  wrap(f, name, label, html`<select id="f-${name}" name="${name}" ${o.optional || !o.empty ? '' : 'required'} ${described(f, name, o)}>${o.empty ? html`<option value="">${o.empty}</option>` : ''}${options(opts, f.raw(name))}</select>`, o)
export const radios = (f: Form, name: string, label: string, opts: readonly [string, string, string?][]) =>
  html`<fieldset class="field ${f.errors[name] ? 'bad' : ''}"><legend>${label}</legend>${f.errors[name] ? html`<p class="err">${f.errors[name]}</p>` : ''}${opts.map(([v, l, h]) =>
    html`<label class="tick"><input type="radio" name="${name}" value="${v}" ${f.raw(name) === v ? 'checked' : ''} required><span>${l}${h ? html`<small>${h}</small>` : ''}</span></label>`)}</fieldset>`
export const tick = (f: Form, name: string, label: any, hint: any = '') =>
  html`<div class="field ${f.errors[name] ? 'bad' : ''}">${f.errors[name] ? html`<p class="err">${f.errors[name]}</p>` : ''}<label class="tick"><input type="checkbox" name="${name}" value="1" ${f.raw(name) && f.raw(name) !== '0' ? 'checked' : ''}><span>${label}${hint ? html`<small>${hint}</small>` : ''}</span></label></div>`
export const upload = (f: Form, name = 'photo', label = 'Photo') =>
  wrap(f, name, label, html`<input id="f-${name}" name="${name}" type="file" accept="image/*" data-shrink ${described(f, name, {})}>`, { optional: true, hint: 'We shrink photos and remove location data before anyone sees them.' })
export const problems = (f: Form) => {
  const n = Object.keys(f.errors).length
  return n ? html`<p class="notice bad" role="alert">${f.errors._ ?? `${plural(n, 'thing')} to fix before we can save this.`}</p>` : ''
}

export const countySelect = (f: Form, name = 'county', label = 'County', o: FieldOpts & { empty?: string } = {}) => select(f, name, label, COUNTIES, { empty: 'No county', optional: true, ...o })
export const countrySelect = (f: Form, name = 'country', label = 'Country', o: FieldOpts & { empty?: string } = {}) => select(f, name, label, COUNTRIES, { empty: 'Choose a country', ...o })

export const tabs = (items: [string, string, boolean][]) =>
  html`<nav class="tabs" aria-label="Sections">${items.map(([href, label, on]) => html`<a href="${href}" ${on ? html`aria-current="page"` : ''}>${label}</a>`)}</nav>`
export const empty = (text: any, act: any = '') => html`<div class="empty"><p>${text}</p>${act}</div>`
export const linkBtn = (href: string, label: any, cls = '') => html`<a class="btn ${cls}" href="${href}">${label}</a>`
export const older = (href: string | null, label = 'Show older') => (href ? html`<p class="older"><a class="btn quiet" href="${href}">${label}</a></p>` : '')

export const head = (title: any, act: any = '', sub: any = '') => html`<header class="head"><div><h1>${title}</h1>${sub ? html`<p class="meta">${sub}</p>` : ''}</div>${act}</header>`

/** Filter bar that works as a plain GET form. */
export const filters = (path: string, controls: any) => html`<form class="filters" action="${path}" role="search">${controls}<button class="btn quiet">Search</button></form>`
export const pickOne = (name: string, label: string, opts: readonly Option[], current: string, any: string) =>
  html`<label><span class="vh">${label}</span><select name="${name}"><option value="">${any}</option>${options(opts, current)}</select></label>`
export const searchBox = (value: string, label: string) => html`<label class="grow"><span class="vh">${label}</span><input type="search" name="q" value="${value}" placeholder="${label}" maxlength="100"></label>`

export const personLine = (u: Row, sub: any = '', act: any = '') =>
  html`<li class="row"><a class="row-main" href="/people/${u.id}">${avatar(u as any)}<span><b>${u.name}</b>${u.role && u.role !== 'member' ? html` <span class="tag">${u.role}</span>` : ''}<span class="meta">${sub}</span></span></a>${act}</li>`

/** WhatsApp first: it's how most links travel between Liberia and the diaspora. */
export function share(url: string, text: string) {
  return html`<div class="share"><a class="btn quiet" rel="noopener noreferrer" target="_blank" href="https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}">${icon('share')} Share on WhatsApp</a></div>`
}
export const report = (kind: string, id: number, label = 'Report') => html`<a class="quiet-link" href="/report?kind=${kind}&amp;id=${id}">${label}</a>`

export const vouchCount = (id: number) => Number(all('SELECT count(*) n FROM vouches v JOIN users u ON u.id=v.voucher WHERE v.user_id=? AND u.status=?', id, 'active')[0]!.n)
/** The trust line shown wherever money, work or a stranger is involved. */
export function trust(u: Row | undefined, since: string) {
  if (!u) return ''
  const n = vouchCount(u.id)
  return html`<a class="row-main trust" href="/people/${u.id}">${avatar(u as any)}<span><b>${u.name}</b><span class="meta">${n ? html`Vouched for by ${plural(n, 'member')}` : 'No one has vouched for them yet'}${u.email_verified ? ' · Email confirmed' : ''} · Joined ${since}</span></span></a>`
}
