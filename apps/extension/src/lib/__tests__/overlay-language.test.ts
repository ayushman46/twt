/** The strings on x.com follow the language in Settings, even if the page that stores them was closed too early. */
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { OVERLAY_EN, overlayStringsItem } from '@/i18n/overlay-en';
import { DEFAULT_SETTINGS, settingsItem } from '../storage';

const HI = { locale: 'hi-IN-u-nu-latn', strings: { 'overlay.saved': 'सेव हुआ' } };

beforeEach(() => {
  fakeBrowser.reset();
  vi.resetModules();
  vi.stubGlobal('navigator', { languages: ['en-US'] });
});

async function overlay() {
  const o = await import('@/entrypoints/x-bridge.content/overlay');
  await o.loadOverlayStrings();
  return () => o.ot('overlay.saved');
}

it('leftover Hindi strings are not shown once the language is English (i18n-overlay-language-stuck)', async () => {
  await overlayStringsItem.setValue(HI);
  for (const language of ['en', 'auto'] as const) {
    vi.resetModules();
    await settingsItem.setValue({ ...DEFAULT_SETTINGS, language });
    expect((await overlay())()).toBe(OVERLAY_EN['overlay.saved']);
  }
});

it('Hindi stays Hindi, and a change while X is open is followed', async () => {
  await overlayStringsItem.setValue(HI);
  await settingsItem.setValue({ ...DEFAULT_SETTINGS, language: 'hi' });
  const text = await overlay();
  expect(text()).toBe('सेव हुआ');
  await settingsItem.setValue({ ...DEFAULT_SETTINGS, language: 'en' });
  await vi.waitFor(() => expect(text()).toBe(OVERLAY_EN['overlay.saved']));
});
