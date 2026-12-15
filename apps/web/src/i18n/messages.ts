import { type Locale } from "./locales";

/**
 * The message catalogue.
 *
 * English is the source of truth: `hi` is typed as `Record<MessageKey, string>`,
 * so a key added to `en` and forgotten in `hi` fails `tsc`, not production. That
 * is the whole reason this is a TypeScript file and not JSON — a missing
 * translation should be a compile error in the same commit that adds the English
 * string.
 *
 * Scope today is the `/status` page and the strings `buildPublicStatus` returns —
 * the one customer-facing surface that is fully translated. Everything else is
 * still English, and `docs/I18N.md` says so rather than leaving a reader to
 * assume the site is bilingual.
 *
 * Placeholders are `{name}` and are filled by `translate()`. Do not reorder them
 * arbitrarily in a translation: Hindi word order differs from English, so move
 * them within the sentence, never drop one.
 */
export const en = {
  // --- Public status: the verdict banner -------------------------------
  "status.headline.operational": "All services are operating normally",
  "status.headline.degraded": "Some services are degraded",
  "status.headline.disruption": "Service disruption",

  // --- Public status: the three components ------------------------------
  "status.component.website.name": "Website, sign-in and checkout",
  "status.component.website.ok":
    "Pages, sign-in and wallet payments are responding normally.",
  "status.component.website.degraded":
    "Some requests are failing right now. Signing in and paying still work, but a retry may be needed.",
  "status.component.updates.name": "Request updates",
  "status.component.updates.ok":
    "Quotes, notifications and payment confirmations are being processed on schedule.",
  "status.component.updates.degraded":
    "Quotes, notifications or payment confirmations may arrive later than usual.",
  "status.component.tracking.name": "Shipment tracking",
  "status.component.tracking.comingSoon":
    "Not available yet. Tracking will appear here once carrier integration is switched on.",
  "status.component.tracking.ok":
    "Live carrier statuses are shown on each request.",

  // --- Public status: the page -----------------------------------------
  "status.title": "Service status",
  "status.description":
    "Current operating state of the ShipIN website, checkout, request updates and shipment tracking, read from the same automated check the deployment is verified against.",
  "status.back": "Back to {name}",
  "status.intro":
    "Read from the same automated check this deployment is verified against. It is refreshed when you load the page, and the last 24 hours of hourly checks are shown below. There is no uptime figure, because we do not measure one.",
  "status.state.operational": "Operational",
  "status.state.degraded": "Degraded",
  "status.state.comingSoon": "Not available yet",
  "status.state.disrupted": "Disrupted",
  "status.history":
    "Over the last 24 hours, {degraded} of {checks} hourly checks recorded a degraded service. That is a sample of hourly checks, not an uptime percentage.",
  "status.about.title": "What this page is and is not",
  "status.about.live":
    "It is a live check performed when you opened this page, plus an hourly sample covering the last 24 hours. If it looks stale, reload it.",
  "status.about.noSla":
    "It is not a service-level agreement. No uptime percentage or response time is promised here or anywhere else on the site.",
  "status.about.broken":
    "If something is wrong and this page says otherwise, the automatic check is what failed — tell us and we will look.",
  "status.report": "Report a problem:",

  // --- Language switcher -------------------------------------------------
  "locale.label": "Language",
} as const;

export type MessageKey = keyof typeof en;

/**
 * Hindi. Written as a sentence a Hindi reader would use, not a word-for-word
 * gloss — but every factual claim matches the English exactly, because the page
 * makes promises (a sample, not an uptime figure; not an SLA) and the same
 * promises have to hold in both languages.
 */
export const hi: Record<MessageKey, string> = {
  "status.headline.operational": "सभी सेवाएँ सामान्य रूप से चल रही हैं",
  "status.headline.degraded": "कुछ सेवाओं में गड़बड़ी है",
  "status.headline.disruption": "सेवा बाधित है",

  "status.component.website.name": "वेबसाइट, साइन-इन और चेकआउट",
  "status.component.website.ok":
    "पेज, साइन-इन और वॉलेट भुगतान सामान्य रूप से काम कर रहे हैं।",
  "status.component.website.degraded":
    "अभी कुछ अनुरोध विफल हो रहे हैं। साइन-इन और भुगतान अभी भी काम करते हैं, पर दोबारा कोशिश करनी पड़ सकती है।",
  "status.component.updates.name": "अनुरोध अपडेट",
  "status.component.updates.ok":
    "कोटेशन, सूचनाएँ और भुगतान की पुष्टि समय पर भेजी जा रही हैं।",
  "status.component.updates.degraded":
    "कोटेशन, सूचनाएँ या भुगतान की पुष्टि सामान्य से देर से आ सकती हैं।",
  "status.component.tracking.name": "शिपमेंट ट्रैकिंग",
  "status.component.tracking.comingSoon":
    "अभी उपलब्ध नहीं है। कैरियर इंटीग्रेशन चालू होते ही ट्रैकिंग यहाँ दिखने लगेगी।",
  "status.component.tracking.ok":
    "हर अनुरोध पर कैरियर की लाइव स्थिति दिखाई जाती है।",

  "status.title": "सेवा स्थिति",
  "status.description":
    "ShipIN की वेबसाइट, चेकआउट, अनुरोध अपडेट और शिपमेंट ट्रैकिंग की मौजूदा स्थिति — उसी स्वचालित जाँच से, जिससे हर डिप्लॉयमेंट की पुष्टि होती है।",
  "status.back": "{name} पर वापस",
  "status.intro":
    "यह उसी स्वचालित जाँच से लिया गया है, जिससे हर डिप्लॉयमेंट की पुष्टि होती है। पेज खोलने पर यह ताज़ा होता है, और नीचे पिछले 24 घंटों की घंटेवार जाँचें दिखाई जाती हैं। अपटाइम का कोई आँकड़ा नहीं है, क्योंकि हम उसे मापते नहीं।",
  "status.state.operational": "सामान्य",
  "status.state.degraded": "गड़बड़ी",
  "status.state.comingSoon": "अभी उपलब्ध नहीं",
  "status.state.disrupted": "बाधित",
  "status.history":
    "पिछले 24 घंटों में {checks} घंटेवार जाँचों में से {degraded} में सेवा बाधित दर्ज हुई। यह घंटेवार जाँचों का नमूना है, अपटाइम का प्रतिशत नहीं।",
  "status.about.title": "यह पेज क्या है और क्या नहीं",
  "status.about.live":
    "यह आपके पेज खोलने पर की गई लाइव जाँच है, साथ में पिछले 24 घंटों का घंटेवार नमूना। पुराना लगे तो पेज दोबारा लोड करें।",
  "status.about.noSla":
    "यह कोई सेवा-स्तर समझौता (SLA) नहीं है। यहाँ या साइट पर कहीं भी अपटाइम प्रतिशत या प्रतिक्रिया समय का वादा नहीं किया गया है।",
  "status.about.broken":
    "अगर कुछ गड़बड़ है और यह पेज ऐसा नहीं दिखाता, तो स्वचालित जाँच ही विफल हुई है — हमें बताइए, हम देखेंगे।",
  "status.report": "समस्या बताइए:",

  "locale.label": "भाषा",
};

export const MESSAGES: Record<Locale, Record<MessageKey, string>> = { en, hi };
