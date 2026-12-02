import React, { createContext, useContext, useEffect, useState } from 'react';
import { Languages } from 'lucide-react';
import './i18n.css';

const storageKey = 'project-loop-locale';
const LocaleContext = createContext(null);
const language = value => value === 'zh' ? 'zh' : 'en';
const pickEnglish = en => en;
const pickChinese = (en, zh) => zh;
const dates = Object.fromEntries(['en', 'zh'].map(locale => [
  locale, new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
]));

export function LocaleProvider({ children }) {
  const [locale, update] = useState(() => {
    try { return language(localStorage.getItem(storageKey)); } catch { return 'en'; }
  });
  useEffect(() => {
    function sync(event) {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) update(language(event.newValue));
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  useEffect(() => { document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'; }, [locale]);

  function setLocale(value) {
    const next = language(value);
    update(next);
    try { localStorage.setItem(storageKey, next); } catch { /* Storage can be unavailable in private contexts. */ }
  }

  return <LocaleContext.Provider value={{ locale, setLocale, t: locale === 'zh' ? pickChinese : pickEnglish }}>
    {children}
  </LocaleContext.Provider>;
}

export function useLocale() {
  return useContext(LocaleContext);
}

export function formatTime(value, locale) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dates[language(locale)].format(date) : '';
}

export function LanguageSwitch() {
  const { locale, t, setLocale } = useLocale();
  const next = locale === 'zh' ? 'en' : 'zh';
  return <button type="button" className="language-switch" lang={next} onClick={() => setLocale(next)}>
    <Languages size={15} aria-hidden="true"/>{t('中文', 'English')}
  </button>;
}
