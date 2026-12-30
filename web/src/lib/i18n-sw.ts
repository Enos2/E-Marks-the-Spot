/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/i18n-sw.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Swahili (Kiswahili) translations of the website's texts. The key is the exact English text used in the code; the value is the Swahili.
 *
 * DETAILED EXPLANATION:
 *   PHASE 1 covers: the menu and the user menu, the top bar and footers, the sign-up page (with the consent sentence), the Getting started checklist (the texts also come from the server in English
 *   and are matched here), the "We updated our Terms" window and the crash screen. Everything else is still English and is shown in English until it is added here.
 *   HOW TO ADD A TRANSLATION: (1) in the page, replace the English text by t("the English text") (use {name} gaps for values and pass them: t("Hi {name}", { name })); (2) add the same English text as a
 *   key below with its Swahili. A unit test (server/tests/unit/i18n.test.ts) checks that every {gap} appears in both the key and the translation and that no translation is empty.
 *   QUALITY: these translations were written by an AI assistant. They MUST be reviewed by a native Kiswahili speaker (ideally a Kenyan one) before launch, especially the safety wording. The legal
 *   pages (Privacy Policy, Terms) are NOT translated here on purpose: a lawyer must approve any translation of legal text.
 *   Emails, notifications and error messages written by the SERVER are still English.
 *
 * AI NOTE: Keep the English key exactly as it is in the code, including punctuation. Do not put HTML in a translation. Keep {gaps} unchanged.
 */
export const SW_DICTIONARY: Readonly<Record<string, string>> = {
  // ---- menu and navigation
  Home: "Mwanzo",
  Map: "Ramani",
  Explore: "Gundua",
  Collections: "Mikusanyiko",
  Places: "Maeneo",
  Hunts: "Uwindaji",
  Activity: "Shughuli",
  Insights: "Takwimu",
  Assistant: "Msaidizi",
  Plus: "Plus",
  Admin: "Msimamizi",
  "My Marks": "Alama zangu",
  Profile: "Wasifu",
  Mark: "Alama",
  "Mark a spot": "Weka alama mahali",

  // ---- user menu
  "My profile": "Wasifu wangu",
  Appearance: "Mwonekano",
  Notifications: "Arifa",
  Settings: "Mipangilio",
  Support: "Msaada",
  "My data": "Data yangu",
  "Privacy, terms and safety": "Faragha, masharti na usalama",
  "Admin panel": "Paneli ya msimamizi",
  "Sign out": "Toka",
  Language: "Lugha",

  // ---- top bar, banners, footers
  "Search places, memories, or adventures...": "Tafuta maeneo, kumbukumbu au matukio...",
  "Search places, memories, or adventures": "Tafuta maeneo, kumbukumbu au matukio",
  "Notifications, {n} unread": "Arifa, {n} hazijasomwa",
  "Please verify your email address. We sent you a link.": "Tafadhali thibitisha anwani yako ya barua pepe. Tumekutumia kiungo.",
  "Sent! Check your inbox.": "Imetumwa! Angalia kikasha chako.",
  "Resend email": "Tuma tena barua pepe",
  "Sending...": "Inatuma...",
  "Starting E Marks the Spot...": "E Marks the Spot inaanza...",
  "Sign in": "Ingia",
  "Create account": "Fungua akaunti",
  Privacy: "Faragha",
  Terms: "Masharti",
  Safety: "Usalama",
  "© {year} E Marks the Spot. Mark the places you have been.": "© {year} E Marks the Spot. Weka alama maeneo uliyofika.",
  "Discover. Explore. Remember.": "Gundua. Chunguza. Kumbuka.",
  "Mark the places you have been, keep the photos and stories, join treasure hunts, and never lose a good memory again.":
    "Weka alama maeneo uliyofika, hifadhi picha na hadithi, jiunge na uwindaji wa hazina, na usipoteze kumbukumbu nzuri tena.",

  // ---- sign-up page
  "Create your account": "Fungua akaunti yako",
  "Start marking the places that matter to you. Your marks stay private until you choose to share them.":
    "Anza kuweka alama maeneo yanayokuhusu. Alama zako hubaki za faragha hadi uamue kuzishiriki.",
  "Invite code": "Msimbo wa mwaliko",
  "E Marks the Spot is in a closed beta. Use the code you were sent.": "E Marks the Spot iko katika majaribio ya kufungwa. Tumia msimbo uliotumiwa.",
  Email: "Barua pepe",
  Username: "Jina la mtumiaji",
  "3-30 characters: letters, numbers and underscores.": "Herufi 3 hadi 30: herufi, nambari na mistari ya chini.",
  "Display name": "Jina la kuonyesha",
  Password: "Nenosiri",
  "At least 10 characters. Avoid common passwords and your own name.": "Angalau herufi 10. Epuka manenosiri ya kawaida na jina lako.",
  "Confirm password": "Thibitisha nenosiri",
  "I am at least {age} years old (or I have a parent or guardian's permission) and I agree to the":
    "Nina umri wa angalau miaka {age} (au nina ruhusa ya mzazi au mlezi) na nakubali",
  "Terms of Use": "Masharti ya Matumizi",
  "and the": "na",
  "Privacy Policy": "Sera ya Faragha",
  "Creating account...": "Inafungua akaunti...",
  "Already have an account?": "Tayari una akaunti?",
  "Please enter a valid email address.": "Tafadhali weka anwani sahihi ya barua pepe.",
  "Username must be 3-30 characters: letters, numbers and underscores only.": "Jina la mtumiaji liwe na herufi 3 hadi 30: herufi, nambari na mistari ya chini tu.",
  "Display name must be between 1 and 60 characters.": "Jina la kuonyesha liwe na herufi 1 hadi 60.",
  "Password must be at least 10 characters long.": "Nenosiri liwe na angalau herufi 10.",
  "The two passwords do not match.": "Manenosiri mawili hayalingani.",
  "Sign-up is by invitation during the beta. Please enter your invite code.": "Kujisajili ni kwa mwaliko wakati wa majaribio. Tafadhali weka msimbo wako wa mwaliko.",
  "Please tick the box to agree to the Terms of Use and the Privacy Policy.": "Tafadhali tia alama kwenye kisanduku kukubali Masharti ya Matumizi na Sera ya Faragha.",

  // ---- Getting started checklist
  "Getting started": "Kuanza",
  Hide: "Ficha",
  "{done} of {total} done": "{done} kati ya {total} zimekamilika",
  "(optional)": "(si lazima)",
  "Do it": "Fanya",
  "Getting started progress": "Maendeleo ya kuanza",
  "Verify your email": "Thibitisha barua pepe yako",
  "Open the link we emailed you. It lets us send receipts and password resets.": "Fungua kiungo tulichokutumia kwa barua pepe. Kinatuwezesha kutuma stakabadhi na kuweka upya nenosiri.",
  "Mark your first spot": "Weka alama mahali pako pa kwanza",
  "Pin a place you have been. It stays private until you choose to share it.": "Weka alama mahali ulipofika. Hubaki pa faragha hadi uamue kushiriki.",
  "Add an emergency contact": "Ongeza mtu wa dharura",
  "So the I am lost button can reach someone you trust. Do this before you need it.": "Ili kitufe cha \"Nimepotea\" kimfikie mtu unayemwamini. Fanya hivi kabla ya kuhitaji.",
  "Follow an explorer": "Fuata mgunduzi",
  "Find people to follow in Explore, People.": "Tafuta watu wa kufuata katika Gundua, Watu.",
  "Pick what you enjoy": "Chagua unachopenda",
  "So your Home feed is useful from day one.": "Ili ukurasa wako wa Mwanzo uwe wa manufaa tangu siku ya kwanza.",
  "Add a photo or a few words about you": "Weka picha au maneno machache kukuhusu",
  "Explorers like to know who they follow.": "Wagunduzi hupenda kujua wanamfuata nani.",
  "Turn on two-factor sign-in": "Washa uthibitishaji wa hatua mbili",
  "An extra lock on your account. Recommended, not required.": "Kufuli ya ziada kwa akaunti yako. Inapendekezwa, si lazima.",

  // ---- "We updated our Terms" window
  "We updated our Terms": "Tumesasisha Masharti yetu",
  "To keep using E Marks the Spot, please read and accept our": "Ili kuendelea kutumia E Marks the Spot, tafadhali soma na ukubali",
  and: "na",
  "I agree and continue": "Nakubali na kuendelea",
  "Saving...": "Inahifadhi...",

  // ---- crash screen
  "Something went wrong": "Hitilafu imetokea",
  "Sorry about that. The page could not be shown. The team has been told automatically (no personal details are sent).":
    "Samahani. Ukurasa haukuweza kuonyeshwa. Timu imearifiwa kiotomatiki (hakuna maelezo ya kibinafsi yanayotumwa).",
  "Try again": "Jaribu tena",
  "Reload the page": "Pakia ukurasa upya",
  "Contact support": "Wasiliana na msaada",
  "Go to the home page": "Nenda ukurasa wa mwanzo",
};

// File: web/src/lib/i18n-sw.ts
// End of file