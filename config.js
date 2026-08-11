// LMN PPMS — Configuration
// -------------------------------------------------
// 1. Create a free project at https://supabase.com
// 2. Project Settings → API → copy Project URL and anon public key
// 3. Paste them below, then redeploy to Netlify
// 4. Run schema.sql in Supabase → SQL Editor
//
// Leave both empty to stay in offline DEMO mode (localStorage).

window.LMN_CONFIG = {
  SUPABASE_URL: 'https://sdjufgvdsorjetdwxfzd.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNkanVmZ3Zkc29yamV0ZHd4ZnpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYzNTA5MTgsImV4cCI6MjEwMTkyNjkxOH0.97_ztWYV6jW98GMfYAG6cYFIllC8YBjP7DRIzCmtc7Q',

  // App
  APP_NAME: 'LMN PPMS',
  COMPANY: 'Lastmile Networks',
  DEMO_MODE: true  // auto-set to false when URL + key are present
};

window.LMN_CONFIG.DEMO_MODE = !(
  window.LMN_CONFIG.SUPABASE_URL &&
  window.LMN_CONFIG.SUPABASE_ANON_KEY &&
  window.LMN_CONFIG.SUPABASE_URL.includes('supabase')
);
