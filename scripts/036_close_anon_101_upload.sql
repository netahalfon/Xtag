-- 036 · run only AFTER the site with the new signup page is live: nobody uploads a 101 without an account any more.
drop policy if exists "forms101_signup_insert" on storage.objects;
