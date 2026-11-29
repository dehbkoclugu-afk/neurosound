/**
 * Push the store listings and graphics to Google Play.
 *
 * The repo already holds the copy for 21 languages and the graphics; entering
 * them by hand means 21 forms, and every later wording fix means 21 again.
 * This makes `store/google-play/` the source of truth and the Console a
 * rendering of it.
 *
 * Runs on the Play Developer API with no dependencies: a service-account JWT
 * signed with node:crypto, then plain fetch. Everything happens inside one
 * "edit" — Play's transaction — so a failure part-way leaves the live listing
 * untouched.
 *
 * DRY_RUN=1 (the default) deletes the edit instead of committing it, which
 * still exercises authentication, locale validation and every upload. Only
 * DRY_RUN=0 publishes.
 *
 * Env: GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, optionally PACKAGE_NAME, DRY_RUN.
 */

import { createSign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { google } from 'googleapis';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// .pathname stays percent-encoded and breaks under non-ASCII folders.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STORE = join(ROOT, 'store/google-play');
const PACKAGE = process.env.PACKAGE_NAME || 'com.dehbkoclugu.neurosound';
const DRY_RUN = process.env.DRY_RUN !== '0';
// Leaves the listing text, contact details, icon and feature graphic as they
// are on Play, which may have been edited in the Console since.
const SCREENSHOTS_ONLY = process.env.SCREENSHOTS_ONLY === '1';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const UPLOAD = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3';

// Play's own field limits. Exceeding them is rejected at commit, i.e. after
// every upload has already run, so they are checked up front instead.
const LIMITS = { title: 30, shortDescription: 80, fullDescription: 4000 };

// Shown on the store page and used by Play to reach the developer. The site
// has to resolve — the Pages root 404'd until docs/index.html existed, and a
// dead support link is the kind of thing review notices.
const CONTACT = {
  email: 'dehbkoclugu@gmail.com',
  website: 'https://dehbkoclugu-afk.github.io/neurosound/',
};

function serviceAccount() {
  const raw = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set');
  const key = JSON.parse(raw);
  if (!key.client_email || !key.private_key) {
    throw new Error('service account JSON is missing client_email or private_key');
  }
  return key;
}

/** Service-account JWT grant. No googleapis dependency for four lines of crypto. */
async function accessToken(key) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claim = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign('RSA-SHA256').update(claim).end()
    .sign(key.private_key, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${claim}.${signature}`,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`token request failed: ${JSON.stringify(body)}`);
  return body.access_token;
}

async function call(token, method, url, { json, body, contentType } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(json ? { 'content-type': 'application/json' } : {}),
      ...(contentType ? { 'content-type': contentType } : {}),
    },
    body: json ? JSON.stringify(json) : body,
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${method} ${url.replace(API, '').replace(UPLOAD, '')} → ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    throw err;
  }
  return text ? JSON.parse(text) : {};
}

/** `## Short description` / `## Kısa açıklama` and the full-description body. */
function parseListing(markdown) {
  const short = markdown.match(/## (?:Kısa açıklama|Short description)\r?\n([^\r\n]+)/)?.[1]?.trim();
  const full = markdown.match(/## (?:Tam açıklama|Full description)\r?\n([\s\S]+)/)?.[1]?.trim();
  const title = markdown.match(/## (?:Uygulama adı|App name)\r?\n([^\r\n]+)/)?.[1]?.trim();
  return { title, shortDescription: short, fullDescription: full };
}

function collectLocales() {
  return readdirSync(STORE, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(STORE, e.name, 'listing.md')))
    .map((e) => e.name)
    .sort();
}

function screenshotsFor(locale) {
  const dir = join(STORE, 'assets/captioned', locale);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort()
    .map((f) => join(dir, f));
}

/**
 * Clear an image set before re-uploading it, tolerating the 404 Play returns
 * when the set does not exist yet.
 *
 * The delete exists so a second run replaces the screenshots instead of
 * appending to them — Play caps a locale at eight, and four per run would hit
 * that on the third. But a listing that has never had images answers 404, and
 * treating that as a failure stopped the very first upload before it started.
 */
/**
 * Image upload, through the official client.
 *
 * Six hand-rolled attempts all returned 404 "Could not find handler for this
 * request": both hosts, with and without `?uploadType=media`, over fetch and
 * node:https, as simple media and as multipart/related. Only an empty body
 * ever reached a handler, which made it look like a path problem it never was.
 *
 * googleapis is a devDependency used by this script alone — it never reaches
 * the app — and it gets the upload framing right where six guesses did not.
 * The listings still go over plain fetch; only the images needed this.
 */
let publisher = null;
async function playClient(key) {
  if (publisher) return publisher;
  const auth = new google.auth.JWT({
    email: key.client_email,
    key: key.private_key,
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  });
  await auth.authorize();
  publisher = google.androidpublisher({ version: 'v3', auth });
  return publisher;
}

async function uploadImage(key, editId, locale, type, path) {
  const client = await playClient(key);
  await client.edits.images.upload({
    packageName: PACKAGE,
    editId,
    language: locale,
    imageType: type,
    media: {
      mimeType: path.endsWith('.png') ? 'image/png' : 'image/jpeg',
      body: createReadStream(path),
    },
  });
}

async function clearImages(token, editId, locale, type) {
  try {
    await call(token, 'DELETE',
      `${API}/applications/${PACKAGE}/edits/${editId}/listings/${locale}/${type}`);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

async function main() {
  const locales = collectLocales();
  console.log(`package ${PACKAGE}`);
  console.log(`${locales.length} listings: ${locales.join(' ')}`);
  console.log(DRY_RUN ? 'DRY RUN — the edit is discarded, nothing is published\n'
                      : 'PUBLISHING — the edit will be committed\n');

  // Validate before touching the API: a length overrun is only reported at
  // commit, long after every image has been uploaded.
  const listings = {};
  let invalid = false;
  for (const locale of locales) {
    const parsed = parseListing(readFileSync(join(STORE, locale, 'listing.md'), 'utf8'));
    for (const [field, max] of Object.entries(LIMITS)) {
      const value = parsed[field];
      if (!value) { console.error(`  ${locale}: ${field} is missing`); invalid = true; continue; }
      if (value.length > max) {
        console.error(`  ${locale}: ${field} is ${value.length} chars, limit ${max}`);
        invalid = true;
      }
    }
    listings[locale] = parsed;
  }
  if (invalid) throw new Error('listing content failed validation; nothing was sent');

  const key = serviceAccount();
  // Printed because a 403 here is always about which account was granted what,
  // and the answer is otherwise locked inside a write-only secret.
  console.log(`service account ${key.client_email}`);
  console.log(`project ${key.project_id ?? '(unknown)'}\n`);

  const token = await accessToken(key);
  let edit;
  try {
    edit = await call(token, 'POST', `${API}/applications/${PACKAGE}/edits`, { json: {} });
  } catch (e) {
    if (e.status === 403 || e.status === 401) {
      // "The caller does not have permission" covers two very different
      // problems with the same words. A read that needs app access but no
      // edit separates them: if it succeeds the grant is fine and only edits
      // are barred, which is Play refusing an app that has never had a binary
      // uploaded through the Console.
      let canRead = false;
      try {
        await call(token, 'GET', `${API}/applications/${PACKAGE}/reviews?maxResults=1`);
        canRead = true;
      } catch { /* stays false */ }

      console.error(`\nAuthentication worked — a token was issued and the API answered.`);
      if (canRead) {
        console.error(`This account CAN read ${PACKAGE}, so the grant is in place. Play is
refusing to open an edit, which is what it does for an app that has never had
a binary uploaded through the Console: the first release cannot go through the
API.

  → Upload the AAB to Internal testing in the Play Console once, then run
    this workflow again. Every release after that can use the API.`);
      } else {
        console.error(`This account cannot read ${PACKAGE} either, so it has no access to the app.

  1. Play Console → Users and permissions → invite ${key.client_email}
     and grant it access to ${PACKAGE}. "Edit store listing" is enough;
     this script never touches releases.
  2. Check the invitation was accepted and applies to this app, not only to
     the developer account.

A grant can take a few minutes to take effect.`);
      }
    }
    throw e;
  }
  console.log(`edit ${edit.id} opened\n`);

  // App-level contact details, so the Console stops being the place these
  // live. defaultLanguage is deliberately not sent: it decides which listing
  // every untranslated market falls back to, which is a decision rather than a
  // detail to sync.
  //
  // PATCH, not PUT. PUT replaces the whole resource, so omitting
  // defaultLanguage cleared it and the commit came back "The default language
  // for your application is not currently supported" — after every listing and
  // image in the edit had already uploaded. Nothing was applied, because the
  // edit is a transaction, which is the whole reason for working inside one.
  if (!SCREENSHOTS_ONLY) try {
    await call(token, 'PATCH', `${API}/applications/${PACKAGE}/edits/${edit.id}/details`, {
      json: { contactEmail: CONTACT.email, contactWebsite: CONTACT.website },
    });
    console.log(`  details ok (${CONTACT.email})`);
  } catch (e) {
    console.error(`  details FAILED: ${e.message.split('\n')[0]}`);
  }

  const failures = [];
  const imageFailures = [];
  try {
    for (const locale of locales) {
      if (!SCREENSHOTS_ONLY) try {
        await call(token, 'PUT',
          `${API}/applications/${PACKAGE}/edits/${edit.id}/listings/${locale}`,
          { json: { language: locale, ...listings[locale] } });
        console.log(`  ${locale.padEnd(6)} listing ok`);
      } catch (e) {
        failures.push(`${locale} listing: ${e.message}`);
        console.error(`  ${locale.padEnd(6)} listing FAILED`);
        continue;
      }

      const shots = screenshotsFor(locale);
      if (!shots.length) continue;
      // Images are worth having but not worth losing the text over: the
      // listings are the part that cannot be pasted into the Console in any
      // reasonable time, and an image endpoint that will not answer should not
      // take twenty-one translations down with it.
      try {
        // Replace rather than append: re-running must not stack duplicates.
        await clearImages(token, edit.id, locale, 'phoneScreenshots');
        for (const path of shots) {
          await uploadImage(key, edit.id, locale, 'phoneScreenshots', path);
        }
        // A clear that quietly did nothing stacked new images on the old ones,
        // and Play only objected at commit once a locale passed eight.
        const { images = [] } = await call(token, 'GET',
          `${API}/applications/${PACKAGE}/edits/${edit.id}/listings/${locale}/phoneScreenshots`);
        if (images.length !== shots.length) {
          throw new Error(`${images.length} screenshots in the edit, expected ${shots.length}`);
        }
        console.log(`  ${locale.padEnd(6)} ${shots.length} screenshots ok`);
      } catch (e) {
        imageFailures.push(`${locale}: ${e.message.split('\n')[0]}`);
        console.error(`  ${locale.padEnd(6)} screenshots SKIPPED`);
      }
    }

    // The feature graphic is per-locale but Play falls back to the default
    // listing, so one upload covers every language.
    // The store icon is not taken from the bundle — Play wants its own 512x512
    // upload, and without it the listing shows no icon at all.
    for (const [type, file] of SCREENSHOTS_ONLY ? [] : [
      ['featureGraphic', 'assets/feature-graphic.png'],
      ['icon', 'assets/icon-512.png'],
    ]) {
      const path = join(STORE, file);
      if (!existsSync(path) || !locales.includes('en-US')) continue;
      try {
        await clearImages(token, edit.id, 'en-US', type);
        await uploadImage(key, edit.id, 'en-US', type, path);
        console.log(`  en-US  ${type} ok (${(statSync(path).size / 1024).toFixed(0)}KB)`);
      } catch (e) {
        imageFailures.push(`${type}: ${e.message.split('\n')[0]}`);
        console.error(`  en-US  ${type} SKIPPED`);
      }
    }

    if (imageFailures.length) {
      console.error(`
${imageFailures.length} image upload(s) skipped:`);
      for (const f of imageFailures) console.error(`  - ${f}`);
      console.error(`Listings still go up. Screenshots and the feature graphic
have to be added in the Console for now; they live in
store/google-play/assets/.`);
    }

    if (failures.length) throw new Error(`${failures.length} listing(s) failed`);
    // A failed locale has already had its images cleared; committing would
    // leave it with none. Screenshots are the whole job here, so all or nothing.
    if (SCREENSHOTS_ONLY && imageFailures.length) throw new Error('screenshots failed; edit discarded');

    if (DRY_RUN) {
      await call(token, 'DELETE', `${API}/applications/${PACKAGE}/edits/${edit.id}`);
      console.log('\ndry run complete — edit discarded, Play unchanged');
    } else {
      const done = await call(token, 'POST', `${API}/applications/${PACKAGE}/edits/${edit.id}:commit`);
      console.log(`\ncommitted edit ${done.id}`);
    }

    // Best-effort 21-locale sync for subscriptions & lifetime in-app product
    // (runs outside the store-listing edit so missing financial permissions
    // never block store listings or screenshots).
    const iapPath = join(STORE, 'iap-listings.json');
    if (!SCREENSHOTS_ONLY && existsSync(iapPath)) {
      const iapMap = JSON.parse(readFileSync(iapPath, 'utf8'));
      for (const [subKey, productId] of [['yearly', 'premium_yearly'], ['monthly', 'premium_monthly']]) {
        try {
          const sub = await call(token, 'GET', `${API}/applications/${PACKAGE}/subscriptions/${productId}`);
          const byLang = new Map((sub.listings ?? []).map((item) => [item.languageCode, item]));
          let added = 0;
          for (const [lang, copy] of Object.entries(iapMap)) {
            if (!byLang.has(lang) && copy?.[subKey]) {
              byLang.set(lang, {
                languageCode: lang,
                title: String(copy[subKey][0]).slice(0, 55),
                description: String(copy[subKey][1]).slice(0, 80),
              });
              added++;
            }
          }
          if (added > 0 && !DRY_RUN) {
            await call(
              token,
              'PATCH',
              `${API}/applications/${PACKAGE}/subscriptions/${productId}?regionsVersion.version=2022/02&updateMask=listings`,
              { json: { packageName: PACKAGE, productId, listings: [...byLang.values()] } },
            );
            console.log(`  ${productId}: added ${added} localized subscription listings`);
          } else {
            console.log(`  ${productId}: ${byLang.size - added} existing listings (${added} to add)`);
          }
        } catch (e) {
          console.log(`  ${productId} listing sync skipped: ${e.message.split('\n')[0]}`);
        }
      }
      try {
        const sku = 'premium_lifetime';
        const prod = await call(token, 'GET', `${API}/applications/${PACKAGE}/inappproducts/${sku}`);
        const prodListings = { ...(prod.listings ?? {}) };
        let added = 0;
        for (const [lang, copy] of Object.entries(iapMap)) {
          if (!prodListings[lang] && copy?.lifetime) {
            prodListings[lang] = {
              title: String(copy.lifetime[0]).slice(0, 55),
              description: String(copy.lifetime[1]).slice(0, 80),
            };
            added++;
          }
        }
        if (added > 0 && !DRY_RUN) {
          await call(token, 'PATCH', `${API}/applications/${PACKAGE}/inappproducts/${sku}`, {
            json: { packageName: PACKAGE, sku, listings: prodListings },
          });
          console.log(`  ${sku}: added ${added} localized in-app product listings`);
        } else {
          console.log(`  ${sku}: ${Object.keys(prodListings).length - added} existing listings (${added} to add)`);
        }
      } catch (e) {
        console.log(`  premium_lifetime listing sync skipped: ${e.message.split('\n')[0]}`);
      }
    }
  } catch (e) {
    await call(token, 'DELETE', `${API}/applications/${PACKAGE}/edits/${edit.id}`).catch(() => {});
    for (const f of failures) console.error(`  - ${f}`);
    throw e;
  }
}

main().catch((e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
