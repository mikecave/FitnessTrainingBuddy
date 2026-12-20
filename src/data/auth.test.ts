import { describe, expect, it } from 'vitest';
import { BASE_DB_NAME, fetchAuthState, gateFor, localDbName, requestAccessHref, type AuthUser } from './auth';

const owner: AuthUser = { sub: 'o', email: 'o@x', owner: true };
const friend: AuthUser = { sub: 'f/1', email: 'f@x', owner: false };

describe('gateFor', () => {
  it('sign-in off: the app, as before', () => {
    expect(gateFor({ kind: 'off' }, null, false)).toEqual({ show: 'app' });
  });
  it('signed in as the cached user opens the app; a new user switches', () => {
    expect(gateFor({ kind: 'signed-in', user: owner, contact: '' }, owner, true)).toEqual({ show: 'app' });
    expect(gateFor({ kind: 'signed-in', user: friend, contact: '' }, owner, true)).toEqual({ show: 'switch-user', user: friend });
  });
  it('offline: a signed-in device keeps working; a never-signed-in one shows sign-in', () => {
    expect(gateFor({ kind: 'unknown' }, owner, true)).toEqual({ show: 'app' });
    expect(gateFor({ kind: 'unknown' }, null, true)).toEqual({ show: 'sign-in', contact: '' });
    expect(gateFor({ kind: 'unknown' }, null, false)).toEqual({ show: 'app' });
  });
  it('signed out and not approved show their screens', () => {
    expect(gateFor({ kind: 'signed-out', contact: 'c' }, owner, true).show).toBe('sign-in');
    expect(gateFor({ kind: 'not-approved', email: 'f@x', contact: 'c' }, null, true)).toEqual({
      show: 'not-approved',
      email: 'f@x',
      contact: 'c',
    });
  });
});

describe('local database per user', () => {
  it('owner and signed-out keep the original database; others get their own', () => {
    expect(localDbName(null)).toBe(BASE_DB_NAME);
    expect(localDbName(owner)).toBe(BASE_DB_NAME);
    expect(localDbName(friend)).toBe(`${BASE_DB_NAME}-u-f1`);
  });
});

describe('fetchAuthState', () => {
  const respond = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  it('parses each answer', async () => {
    expect(await fetchAuthState(respond(200, { enabled: false }))).toEqual({ kind: 'off' });
    expect(await fetchAuthState(respond(401, { enabled: true, contact: 'c' }))).toEqual({ kind: 'signed-out', contact: 'c' });
    expect(await fetchAuthState(respond(200, { enabled: true, user: { sub: 'o', email: 'o@x' }, owner: true, contact: 'c' }))).toEqual({
      kind: 'signed-in',
      user: { sub: 'o', email: 'o@x', owner: true },
      contact: 'c',
    });
    expect(await fetchAuthState((async () => new Response('<html>')) as typeof fetch)).toEqual({ kind: 'unknown' });
    expect(await fetchAuthState((async () => { throw new Error('offline'); }) as typeof fetch)).toEqual({ kind: 'unknown' });
  });
});

it('request access link includes the email', () => {
  const href = requestAccessHref('owner@x', 'f@x');
  expect(href.startsWith('mailto:owner@x?subject=FitBuddy%20access%20request')).toBe(true);
  expect(decodeURIComponent(href)).toContain("Please add f@x to FitBuddy's ALLOWED_EMAILS.");
});
