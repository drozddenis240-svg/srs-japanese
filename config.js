/* Настройки облака. Это публичные значения — их безопасно хранить в репозитории
   (доступ к данным защищён правилами RLS в базе, см. supabase.sql).
   Где взять: Supabase → Project Settings → API → Project URL и «anon public» key. */
window.SRS_CONFIG = {
  SUPABASE_URL: 'https://donmjkbtrbzyiqzlaown.supabase.co',        // например: 'https://abcdefghijk.supabase.co'
  SUPABASE_ANON_KEY: 'sb_publishable_NNCXeqMiHvoKUV8tjLJ6Jg_pYX8h0vu'    // длинная строка, начинается с 'eyJ…'
};
