# Store listing texts

Ready-to-paste values for the Chrome Web Store, Microsoft Edge Add-ons and addons.mozilla.org (AMO). Name and short description come from `src/_locales/*/messages.json` automatically; the fields below are typed into the store dashboards.

## Packages

| Store | Upload |
| --- | --- |
| Chrome Web Store | `dist/tab-manager-chrome-web-store-<version>.zip` |
| Microsoft Edge Add-ons | `dist/tab-manager-chrome-web-store-<version>.zip` |
| addons.mozilla.org | `dist/tab-manager-firefox-<version>.zip` (source code upload: not required, the package is not minified or bundled) |

## Category

- Chrome Web Store: **Productivity → Tools** (fallback: **Productivity → Workflow & Planning**)
- Edge: **Productivity**
- AMO: **Tabs**

## Detailed description (English)

```
Tab Manager keeps a busy browser under control, without sending anything anywhere.

• Search every open tab by title or address. Accents and capital letters do not matter. Press Enter to jump to the first match, or close a tab right from the results.
• Save a tab, a whole tab group or every tab in the window, and reopen it later with the same name and colour.
• Group tabs by site in one click, see existing groups with their real names and ungroup them.
• Close duplicate tabs. Active and pinned tabs are always kept.
• Close tabs you have not used for a number of days. Active, pinned and sound-playing tabs are never closed, and every close is confirmed by the browser before it is reported.
• Free up memory: put websites to sleep that you have not used for 30 minutes. They stay in the tab bar and load again when you open them. Pinned tabs and tabs with sound stay awake.
• Optional: copy site groups to a folder on your bookmarks bar. Off by default; the bookmarks permission is requested only when you turn it on and given back when you turn it off.

Private by design: no account, no server, no analytics, no network requests. Saved items stay in your browser profile.

Available in English, Turkish, German, Spanish and French. Light and dark themes. Keyboard shortcut Alt+Shift+K.
```

## Detailed description (Turkish)

```
Sekme Yöneticisi kalabalık bir tarayıcıyı hiçbir yere veri göndermeden düzenler.

• Tüm açık sekmeleri başlık veya adrese göre arayın. Aksan ve büyük harf fark etmez. Enter ilk sonuca gider; sekmeyi sonuçtan doğrudan kapatabilirsiniz.
• Bir sekmeyi, bütün sekme grubunu veya penceredeki tüm sekmeleri kaydedin, sonra aynı ad ve renkle geri açın.
• Sekmeleri tek tıkla siteye göre gruplayın (sitenin grubu varsa sekmeler ona eklenir), var olan grupları gerçek adlarıyla görün ve ayırın.
• Yinelenen sekmeleri kapatın. Etkin ve sabitlenmiş sekmeler her zaman korunur.
• Belirli gündür kullanmadığınız sekmeleri kapatın. Etkin, sabitlenmiş ve ses çalan sekmeler asla kapatılmaz; her kapanış tarayıcı doğruladıktan sonra bildirilir.
• Belleği boşalt: 30 dakikadır kullanmadığınız siteleri uyutun. Sekme çubuğunda kalırlar, açtığınızda yeniden yüklenirler. Sabitlenmiş ve ses çalan sekmeler uyanık kalır.
• İsteğe bağlı: site gruplarını yer işaretleri çubuğundaki bir klasöre kopyalayın. Varsayılan kapalı; yer işareti izni yalnız siz açınca istenir.

Tasarım gereği gizli: hesap yok, sunucu yok, analiz yok, ağ isteği yok. Kayıtlar tarayıcı profilinde kalır.

Türkçe, İngilizce, Almanca, İspanyolca ve Fransızca. Açık ve koyu tema. Klavye kısayolu Alt+Shift+K.
```

## Single purpose (Chrome Web Store)

```
Find, organise, save, put to sleep and close the user's open browser tabs.
```

## Permission justifications (Chrome Web Store)

| Field | Text |
| --- | --- |
| tabs | `Reads tab titles and addresses to search open tabs, find duplicates and inactive tabs, and group tabs by site; activates, opens and closes only the tabs the user chooses, and puts unused tabs to sleep when the user presses the button.` |
| tabGroups | `Creates, names, colours and ungroups tab groups when the user groups tabs by site or restores a saved group.` |
| storage | `Stores the tabs and groups the user explicitly saves, locally in the browser profile.` |
| bookmarks (optional) | `Requested only when the user turns on copying site groups to the bookmarks bar; writes bookmarks into the extension's own folder and never deletes bookmarks.` |
| Remote code | `No, I am not using remote code.` |

## Data usage (Chrome Web Store privacy tab)

- Data collected: **none of the listed types**. Tick no boxes.
- Certify all three statements (not sold, not used for unrelated purposes, not used for creditworthiness).
- Privacy policy URL: `https://github.com/soft-ai-solutions/tab-manager/blob/main/PRIVACY.md`

## Firefox (AMO)

- Data collection: the manifest declares `data_collection_permissions: { "required": ["none"] }`; AMO shows "This add-on does not collect data".
- Add-on ID: `{cc60b6fa-0bed-42cd-9676-02016bfcda86}` (keep it for every future version).
- Minimum Firefox: 140.
- Platforms: tick **Firefox (desktop)** only. Do not tick Firefox for Android: it has no tab groups or windows API and the extension is not tested there. `web-ext lint` shows one warning about Android for this reason; it is expected.

## Screenshots

Chrome Web Store needs at least one 1280×800 or 640×400 screenshot; AMO accepts any size. Suggested set: search results, Saved list, Group by site with existing groups, duplicate scan, inactive tabs, dark theme.
