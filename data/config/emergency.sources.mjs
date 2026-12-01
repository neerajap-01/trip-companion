// Emergency contacts, researched by web search on 2026-11-25.
// Each entry lists the page(s) where the number was read. scripts/06-emergency.mjs re-fetches
// every page and checks that each number's digits really appear on it; entries that cannot be
// found on any listed page are demoted to `unconfirmed` in out/emergency.json.
// `phones`: as printed (digits are matched, so separators don't matter).
// Landlines in Kathmandu/Pokhara were renumbered (KTM 4xxxxxx -> 5xxxxxx for some offices, PKR 52xxxx -> 57xxxx):
// older lists online carry stale numbers.

export const CHECKED = '2026-11-25';

export const ENTRIES = [
  // --- National short codes ---
  { name: 'Nepal Police emergency', phones: ['100'], what_for: 'Police emergency, nationwide, free', sources: ['https://www.gov.uk/foreign-travel-advice/nepal/getting-help', 'https://nepalpolice.gov.np/tourist-police'],
    note: 'Nepal Police site shows it in Devanagari ("प्रहरी कन्ट्रोल : १००").' },
  { name: 'Tourist Police hotline', phones: ['1144'], what_for: 'English-speaking tourist police, toll-free from Nepali SIMs', sources: ['https://nepalpolice.gov.np/tourist-police', 'https://www.gov.uk/foreign-travel-advice/nepal/getting-help'] },
  { name: 'Ambulance (Nepal Ambulance Service)', phones: ['102'], what_for: 'Road ambulance in cities (Kathmandu, Pokhara). Not available on the trail: evacuation above the road head is by helicopter via insurer/agency', sources: ['https://www.gov.uk/foreign-travel-advice/nepal/getting-help', 'https://www.ncell.com.np/en/individual/emergency-services-information'] },
  { name: 'Fire brigade', phones: ['101'], what_for: 'Fire', sources: ['https://www.gov.uk/foreign-travel-advice/nepal/getting-help', 'https://www.ncell.com.np/en/individual/emergency-services-information'] },
  { name: 'Nepal Army Search & Rescue', phones: ['1191'], what_for: 'Army search and rescue relief', sources: ['https://www.ncell.com.np/en/individual/emergency-services-information'],
    note: 'Source is a mobile operator (Ncell), not a government page.' },

  // --- Tourist Police offices ---
  { name: 'Tourist Police central office, Bhrikutimandap, Kathmandu', phones: ['01-5347041', '9851289445'], what_for: 'Tourist Police head office (Nepal Tourism Board premises)', sources: ['https://nepalpolice.gov.np/tourist-police', 'https://www.gov.uk/foreign-travel-advice/nepal/getting-help'],
    note: 'Old number 01-4247041 still appears on some pages; it is outdated.' },
  { name: 'Tourist Police Thamel', phones: ['9851289453'], what_for: 'Tourist police in Thamel, Kathmandu', sources: ['https://nepalpolice.gov.np/tourist-police'] },
  { name: 'Tourist Police Pokhara (Kaski)', phones: ['061-462761', '9856082761'], what_for: 'Tourist police in Pokhara (Lakeside area)', sources: ['https://nepalpolice.gov.np/tourist-police', 'https://tourismdepartment.gov.np/pages/tourist-police/'],
    note: 'gandaki.nepalpolice.gov.np prints the landline as 061-452761 (conflict). Prefer the mobile.' },
  { name: 'Gandaki Province Police Office, Pokhara', phones: ['9856028433', '061-452500'], what_for: 'Provincial police for Kaski / Annapurna area', sources: ['https://gandaki.nepalpolice.gov.np/about-us/tourist-police/'] },

  // --- Indian Embassy ---
  { name: 'Embassy of India, Kathmandu: 24x7 emergency', phones: ['9851316807'], what_for: 'Indian nationals: accident, hospitalisation, evacuation, lost passport, round the clock (also WhatsApp)', sources: ['https://www.indembkathmandu.gov.in/contacts', 'https://mea.gov.in/indian-mission.htm?162/Nepal'],
    note: 'A different number (9851107021) circulates in search snippets; it is not on the current contacts page. Do not use it.' },
  { name: 'Embassy of India, Kathmandu: consular (office hours)', phones: ['01-4411466', '01-4440563', '01-4411751'], what_for: 'Consular/passport help, 09:00-17:30 NPT', sources: ['https://www.indembkathmandu.gov.in/contacts', 'https://mea.gov.in/indian-mission.htm?162/Nepal'] },
  { name: 'Embassy of India, Kathmandu: main lines', phones: ['01-4423702', '01-4428279'], what_for: 'General lines. Address: 336 Kapurdhara Marg, Kathmandu 44600', sources: ['https://www.indembkathmandu.gov.in/contacts'] },

  // --- Rescue / mountain medicine ---
  { name: 'Himalayan Rescue Association (HRA), Kathmandu', phones: ['01-4540292', '01-4540293'], what_for: 'Altitude-sickness advice; HRA office Dhobichaur, Lazimpat', sources: ['https://himalayanrescue.org/about-us', 'https://ntb.gov.np/plan-your-trip/before-you-come/safety-in-the-mountains'],
    note: 'NTB also lists 01-4440292/4440293 (likely the pre-renumbering pair). HRA runs aid posts at Manang and Pheriche, NOT on the ABC route.' },

  // --- ACAP (NTNC) ---
  { name: 'ACAP headquarters, Hariyokharka, Pokhara', phones: ['061-431102'], what_for: 'Annapurna Conservation Area Project main office (10:00-17:00)', sources: ['https://epermit.ntnc.org.np/support'] },
  { name: 'ACAP entry permit counter, Pokhara', phones: ['061-453376'], what_for: 'ACAP permits in Pokhara', sources: ['https://epermit.ntnc.org.np/support'] },
  { name: 'ACAP Ghandruk office', phones: ['9846816272'], what_for: 'ACAP unit conservation office, Ghandruk', sources: ['https://epermit.ntnc.org.np/support'] },
  { name: 'ACAP Chhomrong checkpost', phones: ['9769494108', '9846226084'], what_for: 'Last staffed ACAP post before the Sanctuary; register in/out here', sources: ['https://epermit.ntnc.org.np/support'] },
  { name: 'ACAP Birethanti checkpost', phones: ['9769494107', '061-502045', '9856030069'], what_for: 'ACAP checkpost on the Nayapul/Birethanti side', sources: ['https://epermit.ntnc.org.np/support'] },
  { name: 'ACAP Pothana checkpost', phones: ['9769494109', '9846101469'], what_for: 'ACAP checkpost on the Landruk-Pothana-Australian Camp exit', sources: ['https://epermit.ntnc.org.np/support'] },

  // --- Pokhara hospitals ---
  { name: 'Pokhara Academy of Health Sciences (Western Regional / Gandaki Hospital), Ramghat', phones: ['061-570066', '061-570067'], what_for: 'Main government hospital in Pokhara (lines labelled hotline)', sources: ['https://poahs.edu.np/'],
    note: 'Site prints the numbers in Devanagari digits.' },
  { name: 'Fishtail Hospital, Gairapatan, Pokhara', phones: ['061-578999', '061-577553', '9766610044'], what_for: 'Private hospital: emergency (061 lines) and ambulance (mobile)', sources: ['https://fishtailhospital.com.np/'] },
  { name: 'CIWEC Hospital Pokhara, 14th Street, Lakeside', phones: ['061-453082'], what_for: 'Travel-medicine hospital for foreigners; handles evacuation patients', sources: ['https://ciwechospital.com/', 'https://www.norway.no/contentassets/e21b3163014e4048b4ac14aee4931fd5/medical-providers---nepal.pdf'] },
  { name: 'Gandaki Province Police Hospital, Mustang Chowk, Pokhara', phones: ['9856090234', '061467908'], what_for: 'Police hospital with ambulance', sources: ['https://gandaki.nepalpolice.gov.np/about-us/gandaki-province-police-hospital'] },

  // --- Kathmandu hospitals ---
  { name: 'CIWEC Hospital Kathmandu, Lainchaur', phones: ['01-4524111'], what_for: 'Travel-medicine hospital, 24/7', sources: ['https://ciwechospital.com/'],
    note: 'Australian and Norwegian embassy lists give 01-4535232 instead; save both.' },
  { name: 'Grande International Hospital, Dhapasi, Kathmandu', phones: ['01-5159266'], what_for: 'Major private hospital', sources: ['https://www.grandehospital.com/'] },
  { name: 'Grande International Hospital ambulance', phones: ['9801202545', '01-5159077'], what_for: 'Hospital ambulance, Kathmandu', sources: ['https://www.grandehospital.com/'] },
  { name: 'Nepal Mediciti Hospital, Lalitpur', phones: ['01-4217766'], what_for: 'Major private hospital, Kathmandu valley', sources: ['https://www.norway.no/contentassets/e21b3163014e4048b4ac14aee4931fd5/medical-providers---nepal.pdf'],
    note: 'Emergency short code 1134 per the same list (Nepali networks).' },

  // --- Tourism ---
  { name: 'Nepal Tourism Board, Bhrikutimandap, Kathmandu', phones: ['01-5356909'], what_for: 'NTB office (no separate helpline; use 1144)', sources: ['https://ntb.gov.np/contact-us'] },
];

// Could not be confirmed from a fetched source; never shown as verified.
export const UNCONFIRMED = [
  { name: 'Manipal Teaching Hospital, Phulbari, Pokhara', phone: '061-526416 (maybe now 061-576416)', what_for: 'Large teaching hospital in Pokhara', note: 'Official site did not resolve; only a 2022 blog lists 526416, likely pre-renumbering. Confirm locally.', source_url: 'https://nepalidoctors.blogspot.com/2022/01/manipal-teaching-hospital-university.html' },
  { name: 'Gandaki Medical College Teaching Hospital, Pokhara', phone: null, what_for: 'Teaching hospital, east Pokhara', note: 'Official site unreadable (expired TLS certificate); only a principal\'s number (061-550254) found on a journal page.', source_url: 'https://www.nepjol.info/index.php/JGMCN/about/contact' },
  { name: 'Health posts on the ABC route (Ghandruk, Chhomrong)', phone: null, what_for: 'First aid on the trail', note: 'No published phone numbers found for any health post on the route.', source_url: null },
  { name: 'First-aid centre at Machhapuchhre Base Camp', phone: null, what_for: 'First aid at MBC', note: 'The Himalayan Times (5 Oct 2026) says the rural municipality "recently started a first-aid centre at Machhapuchhre Base Camp". No phone, hours or staffing; December operation unknown.', source_url: 'https://thehimalayantimes.com/ampArticle/1040525' },
  { name: 'Tourist Police posts at Ghandruk and Birethanti', phone: null, what_for: 'Tourist police on the trail', note: 'Posts are listed but no numbers are published.', source_url: 'https://nepalpolice.gov.np/tourist-police' },
  { name: 'Tourism Crisis Unit (NTB)', phone: '9751044088', what_for: 'NTB crisis unit', note: 'Only on an old NTB trade page that also carries outdated numbers; may be stale. Use 1144.', source_url: 'https://trade.ntb.gov.np/for-emergency' },
  { name: 'Nepal Mediciti emergency short code', phone: '1134', what_for: 'Mediciti emergency', note: 'Single source (Norwegian Embassy provider list, PDF); hospital site gave no content.', source_url: 'https://www.norway.no/contentassets/e21b3163014e4048b4ac14aee4931fd5/medical-providers---nepal.pdf' },
];
