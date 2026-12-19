-- 028 · 19.12.2026 (Tamuz): "השם של האירוע יהיה בדיוק כמו פעם" — the event name on every shift = the calendar title
-- (manager, client, contact, date, QUOTE NUMBER, place, desks), as managers typed it before "📋 הזנה מאירוע".
-- From now on the Academy pushes the title (RosterPush.gs rpTitle_). This one-time fix renames what was already pushed:
-- the event (event_rosters, retro_events), its shifts (same day + the old short name) and its parking claims.
-- Approved shifts keep their approval (the paid-month lock only fires when an approval is removed). Safe to run twice.
begin;

create temp table ev_title_map (src text primary key, title text not null) on commit drop;
insert into ev_title_map values
 ('vtajcq8i00vcgugig6sio6d9ds', 'עמית-אוניברסיטת ת"א - מרכז הסייבר (Diti Spivak) 29.11.2026 -55192 -אונ'' תל אביב -2 דסק'),
 ('9ncsb605mhbbp122ke4sobn5qk', 'לילך-ביבו פרודקשניס Vivo Productions (ליהי פרידמן) 02.12.2026 -55400 -האנגר 11 - נמל תל אביב -8 דסק'),
 ('ikiernoqnd86hnv0cglk8ei580', 'תמוז-דיפנסטק 2026 - אונ'' תל אביב (רויטל ירון) 02.12.2026 -55426 -אונ'' תל אביב -10 דסק, 4 סקנר - יום 1'),
 ('ijj9jafsgvdo7qsn7uue7enl9o', 'תמוז-דיפנסטק 2026 - אונ'' תל אביב (רויטל ירון) 03.12.2026 -55426 -אונ'' תל אביב -10 דסק, 2 סקנר - יום 2'),
 ('sno7hdjm0rddn89bgfts7g4u3s', 'דניאל-ארומדיה ישראל בע"מ (שביט ווליש) 08.12.2026 -55441 -מתחם חוף הבונים -4 דסק'),
 ('4qiuvqjmkt9erg4atv74o8ageg', 'תמוז-עוזי סלומון (עוזי סלומון) 09.12.2026 -55483 -מלון מצודת דוד, המלך דוד 7 ירושלים -2 דסק'),
 ('5p3goc8hdtq2358r3nnm7a2no8', 'דניאל-CadenceCONNECT (Shawn Chorny) 14.12.2026 -53427 -מלון דן אכדיה הרצליה -4 דסק'),
 ('30hk1naiarsnpiq7io2mbl3dfc', 'דניאל-reign (עדי ניסנבאום) 14.12.2026 -54616 -תל אביב -2 דסק'),
 ('sesveta3ndf3jq9d094hmmci8g', 'עמית-עיריית הרצליה (עיריית הרצליה - אורי נחמני) 14.12.2026 -54845 -אוניברסיטת רייכמן -2 דסק'),
 ('1802evtems154bkpv07gmp7bv8', 'לילך-בטי בוגנים (בטי בוגנים) 15.12.2026 -55330 -דן אכדייה, הרצליה -1 דייל הפקה'),
 ('eqsl2orlm58gu86vp9ra65718k', 'עידן-By הפקות (ליאור גדניאן) 16.12.2026 -55494 -אחוזה מודיעין -2 דסק'),
 ('h6t6obiqfkpflnbiv67rubpgcg', 'עמית-גלובס (יפעת קורן) 16.12.2026 -55536 -הבורסה לניירות ערך תל אביב -3 דסק'),
 ('on756ddam3dk0l94cr55laauvk', 'דניאל- בטי בוגנים (בטי בוגנים) 16.12.2026 -55330 -דן אכדייה, הרצליה -2 דסק'),
 ('fl6vmrpsvet0913478ktaumjkk', 'דניאל-יפעת אמיתי (יפעת אמיתי) 17.12.2026 -55348 -אודיטוריום של החברה לפיתוח - קיסריה -2 דסק'),
 ('9lr9tc2rle451f96vsmlqjji4g', 'עידן-ארז קנלו (ארז קנלו) 17.12.2026 -55292 -משרדי מאנדיי, יצחק שדה 6 תל אביב יפו -1 דסק'),
 ('pccdb674bmb4gae39boivvore0', 'דניאל-אפקט בסד הפקות בע״מ (יחיאל ברוינר) 17.12.2026 -55586 -הילטון תל אביב, הירקון 205, תל אביב -5 דסק'),
 ('uif2muc2b21qtjsj6362skse90', 'דניאל-כלים שלובים (אורית שוויקי) 18.12.2026 -55555 -הילטון תל אביב -1 דסק');

-- shifts first, while the event still carries its old (short) name: same day + same old name
update public.shifts s set event_name = m.title
  from public.event_rosters e join ev_title_map m on m.src = e.src_event_id
 where s.shift_date = e.event_date and s.event_name = e.event_name and e.event_name <> m.title;

update public.expense_claims c set event_name = m.title
  from public.event_rosters e join ev_title_map m on m.src = e.src_event_id
 where c.roster_id = e.id and c.event_name is distinct from m.title;

update public.event_rosters e set event_name = m.title, updated_at = now()
  from ev_title_map m where m.src = e.src_event_id and e.event_name <> m.title;

update public.retro_events r set event_name = m.title
  from ev_title_map m where m.src = r.src_event_id and r.event_name <> m.title;

commit;
