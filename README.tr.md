# Sekme Yöneticisi

Açık tarayıcı sekmelerinizi arayın, kaydedin, gruplayın ve temizleyin, kullanmadıklarınızı uyutun. Her şey cihazınızda kalır: hesap yok, sunucu yok, izleme yok.

**Chrome, Edge, Brave ve diğer Chromium tarayıcılarda (121+)** ve **Firefox'ta (140+)**, Windows, macOS ve Linux üzerinde çalışır. Arayüz tarayıcının dilini izler: Türkçe, İngilizce, Almanca, İspanyolca ve Fransızca.

[English README](README.md)

![Sekme Yöneticisi: bir sözcük yazın, aradığınız açık sekmeyi bulun](docs/media/tab-manager-tr.webp)

## Özellikler

- **Arama:** tüm pencerelerdeki sekmeleri başlık veya adrese göre bulur. Büyük/küçük harf ve aksan farkını yok sayar (`istanbul` yazınca `İstanbul` bulunur). `Enter` ilk sonucu açar, ok tuşları sonuçlarda gezer, × veya `Delete` sekmeyi kapatır. Üstte kaç sekme ve pencere açık olduğu görünür.
- **Kaydedilenler:** tek sekmeyi, bütün grubu veya penceredeki tüm sekmeleri kaydeder, sonra aynı ad ve renkle sekme grubu olarak geri açar. Yalnız parola içermeyen `http`/`https` adresleri kaydedilir. Silme ikinci basışla onaylanır. Bozuk bir kayıt diğerlerini gizlemez.
- **Siteye göre grupla:** aynı penceredeki aynı sitenin gruplanmamış sekmelerini adlı bir gruba toplar. Sitenin zaten bir grubu varsa sekmeler o gruba eklenir, aynı sitenin tekrar eden grupları birleştirilir; sizin kendi adınızı verdiğiniz gruplara dokunulmaz. Var olan gruplar gerçek ad ve renkleriyle listelenir, tek tek ayrılabilir. Sabitlenmiş sekmeler gruplanmaz.
- **Yer işaretleri (isteğe bağlı):** site gruplarını yer işaretleri çubuğundaki bir klasöre kopyalar. Varsayılan kapalı; izni yalnız siz açınca ister. Yer işareti silmez, iki kez çalıştırınca hiçbir şeyi iki kez eklemez.
- **Yinelenen sekmeler:** aynı adresteki kopyaları bulup fazlasını kapatır. Etkin ve sabitlenmiş sekmeler her zaman korunur.
- **Belleği boşalt:** 30 dakikadır kullanmadığınız siteleri uyutur. Sekme çubuğunda kalırlar, açtığınızda yeniden yüklenirler. Bulunduğunuz sekme, sabitlenmiş sekmeler ve ses çalanlar uyanık kalır; hiçbir sekme kapatılmaz. Göndermediğiniz bir formdaki yazı kaybolabilir.
- **Etkin olmayan sekmeler:** N gündür (1-3650) kullanmadığınız sekmeleri bulur, onaylayınca kapatır. Etkin, sabitlenmiş ve ses çalan sekmeler asla kapatılmaz. Tarayıcı kapandığını doğrulamadan başarı bildirilmez.

Klavye: `Alt+Shift+K` (macOS: `Option+Shift+K`) pencereyi açar. Değiştirmek için `chrome://extensions/shortcuts` veya Firefox'ta `about:addons` → dişli → *Manage Extension Shortcuts*. Pencere açıkken `Ctrl+K` / `⌘K` aramaya odaklanır.

## Kurulum

- **Chrome, Brave ve diğer Chromium tarayıcılar:** [Chrome Web Mağazası](https://chromewebstore.google.com/detail/gjdhflocoajpipmnonbmeipmnoaefpdc)
- **Edge:** [Edge Eklentileri](https://microsoftedge.microsoft.com/addons/detail/geenimnpbipnpjloalmllabegmfieohb)
- **Firefox:** [Firefox Eklentileri](https://addons.mozilla.org/firefox/addon/tab-manager-save-group-sleep/)

Adım adım ekip rehberi: [docs/TEAM-INSTALL.html](docs/TEAM-INSTALL.html) (her ZIP'in içinde de var).

Kaynaktan derleme:

```bash
npm ci
npm run build   # dist/chromium, dist/firefox ve ZIP'ler
```

## İzinler

| İzin | Neden |
| --- | --- |
| `tabs` | Arama, kopya, eski sekme ve gruplama için sekme başlık ve adreslerini okumak; seçtiğiniz sekmeyi açmak, öne almak, kapatmak, kullanmadıklarınızı uyutmak. |
| `tabGroups` | Sekme grubu oluşturmak, adlandırmak, renklendirmek, ayırmak. |
| `storage` | Kaydettiğiniz sekme ve grupları tarayıcı profilinde tutmak. |
| `bookmarks` (isteğe bağlı) | Yalnız "Grupları Yer İşaretleri çubuğuna da kopyala" açıldığında. |

Ağ isteği, uzak kod, kendiliğinden çalışan içerik betiği yok. Chromium'daki küçük arka plan işçisi (`src/background.js`) hiçbir şey okumaz ve saklamaz; yalnızca siz sekmelerinizi kullanırken pencerenin hızlı açılmasını sağlar. Ayrıntı: [PRIVACY.md](PRIVACY.md).

Ekran görüntüsü artık ayrı bir eklenti: [Pagepic](https://github.com/soft-ai-solutions/pagepic).

## Geliştirme

```bash
npm ci
npm run check   # lint + birim testleri (kapsam eşikli) + gerçek Chromium testleri
```

## Lisans

[MIT](LICENSE)
