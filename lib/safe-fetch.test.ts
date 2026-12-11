import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BlockedUrlError,
  isAllowedHostname,
  isSpecialUseIp,
  parsePublicUrl,
  safeFetch,
} from './safe-fetch';

test('special-use IPv4 addresses are blocked', () => {
  for (const ip of [
    '0.0.0.0',
    '10.0.0.5',
    '100.64.0.1',
    '100.127.255.255',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
  ]) {
    assert.equal(isSpecialUseIp(ip), true, ip);
  }
});

test('public IPv4 addresses are allowed', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '151.101.1.140']) {
    assert.equal(isSpecialUseIp(ip), false, ip);
  }
});

test('special-use IPv6 addresses are blocked', () => {
  for (const ip of [
    '::',
    '::1',
    '[::1]',
    'fe80::1',
    'fe80::1%eth0',
    'fc00::1',
    'fd12:3456::1',
    'fec0::1',
    'ff02::1',
    '2001:db8::1',
    '2001::1',
    '100::1',
    '::127.0.0.1',
  ]) {
    assert.equal(isSpecialUseIp(ip), true, ip);
  }
});

test('IPv6 addresses embedding a private IPv4 address are blocked', () => {
  for (const ip of [
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:0:10.0.0.1',
    '64:ff9b::10.0.0.1',
    '64:ff9b::a9fe:a9fe',
    '2002:c0a8:0101::1',
  ]) {
    assert.equal(isSpecialUseIp(ip), true, ip);
  }
});

test('public IPv6 addresses are allowed, including ones embedding a public IPv4', () => {
  for (const ip of ['2606:4700:4700::1111', '2a00:1450:4001:80b::200e', '::ffff:8.8.8.8', '64:ff9b::808:808', '2002:0808:0808::1']) {
    assert.equal(isSpecialUseIp(ip), false, ip);
  }
});

test('non-IP input counts as special-use', () => {
  assert.equal(isSpecialUseIp('example.com'), true);
  assert.equal(isSpecialUseIp(''), true);
});

test('local hostnames are rejected', () => {
  for (const host of ['localhost', 'LOCALHOST.', 'api.localhost', 'printer.local', 'metadata.google.internal', 'nas.lan', 'router.home.arpa', 'intranet', '']) {
    assert.equal(isAllowedHostname(host), false, host);
  }
});

test('public hostnames and IP literals are allowed', () => {
  for (const host of ['example.com', 'cdn.prod.website-files.com', 'hooks.zapier.com', '8.8.8.8', '[2606:4700:4700::1111]']) {
    assert.equal(isAllowedHostname(host), true, host);
  }
});

test('parsePublicUrl only accepts public http(s) URLs without credentials', () => {
  assert.ok(parsePublicUrl('https://example.com/a.css'));
  assert.ok(parsePublicUrl('http://example.com:8080/hook'));
  assert.equal(parsePublicUrl('ftp://example.com/'), null);
  assert.equal(parsePublicUrl('file:///etc/passwd'), null);
  assert.equal(parsePublicUrl('data:text/plain,hi'), null);
  assert.equal(parsePublicUrl('https://user:pass@example.com/'), null);
  assert.equal(parsePublicUrl('http://127.0.0.1:3000/'), null);
  assert.equal(parsePublicUrl('http://0x7f.1/'), null);
  assert.equal(parsePublicUrl('http://2130706433/'), null);
  assert.equal(parsePublicUrl('http://[::ffff:169.254.169.254]/latest/meta-data'), null);
  assert.equal(parsePublicUrl('http://localhost:3000/'), null);
  assert.equal(parsePublicUrl('not a url'), null);
});

test('safeFetch refuses blocked targets before connecting', async () => {
  for (const url of ['http://127.0.0.1:1/', 'http://localhost/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd']) {
    await assert.rejects(safeFetch(url), BlockedUrlError, url);
  }
});

test('parsePublicUrl accepts private hosts only when explicitly allowed', () => {
  assert.equal(parsePublicUrl('http://n8n:5678/webhook'), null);
  assert.equal(parsePublicUrl('http://n8n:5678/webhook', true)?.host, 'n8n:5678');
  assert.equal(parsePublicUrl('http://192.168.1.10/hook', true)?.hostname, '192.168.1.10');
  assert.equal(parsePublicUrl('ftp://n8n/hook', true), null);
  assert.equal(parsePublicUrl('http://user:pass@n8n/hook', true), null);
});
