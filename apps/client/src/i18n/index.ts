import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en.json';
import id from './id.json';

export type Lang = 'en' | 'id';

export function browserLang(): Lang {
  const saved = localStorage.getItem('iw.lang');
  if (saved === 'en' || saved === 'id') return saved;
  return (navigator.languages ?? [navigator.language]).some((l) => l.toLowerCase().startsWith('id')) ? 'id' : 'en';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, id: { translation: id } },
  lng: browserLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
  saveMissing: true,
  missingKeyHandler: (lngs, _ns, key) => {
    if (import.meta.env.DEV) console.warn(`missing translation ${lngs.join(',')}: ${key}`);
  },
});

export function setLang(l: Lang): void {
  localStorage.setItem('iw.lang', l);
  void i18n.changeLanguage(l);
  document.documentElement.lang = l;
}

/** Locale-aware formatting (Intl) for numbers, money and dates. */
export function fmtNum(n: number): string {
  return new Intl.NumberFormat(i18n.language === 'id' ? 'id-ID' : 'en-US').format(n);
}
export function fmtIdr(n: number): string {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(n);
}
export function fmtTime(d: Date | string): string {
  return new Intl.DateTimeFormat(i18n.language === 'id' ? 'id-ID' : 'en-US', { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
}
export function fmtDate(d: Date | string): string {
  return new Intl.DateTimeFormat(i18n.language === 'id' ? 'id-ID' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d));
}
export function fmtRaceMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '--:--.-';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const t = Math.floor((ms % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`;
}
export function itemName(n: { en: string; id: string } | undefined): string {
  if (!n) return '';
  return i18n.language === 'id' ? n.id : n.en;
}

export default i18n;
