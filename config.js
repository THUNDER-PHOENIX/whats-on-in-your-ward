// Where the shared event database lives.
//
// Leave both values empty and the board runs from the bundled events.json plus
// this browser's own storage, which is how it works with no backend at all.
//
// After the Supabase project exists, paste its Project URL and anon public key
// here. Both are public values that ship inside this page by design; the anon
// key can only read published events and add new ones (see supabase-setup.sql).
window.EVENT_BOARD = {
  supabaseUrl: 'https://owxfeagmmgaxlloqcrfl.supabase.co',
  supabaseAnonKey: 'sb_publishable_YJR_x4pK_kSrF7UrPmssFA_aLGBQ_5W',
};
