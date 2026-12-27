# Sekme Yöneticisi

Açık tarayıcı sekmelerini ara, kaydet, grupla ve temizle. Her şey cihazında kalır: hesap yok, sunucu yok, izleme yok.

**Chrome, Edge, Brave ve diğer Chromium tarayıcılarda (121+)** ve **Firefox'ta (140+)**, Windows, macOS ve Linux üzerinde çalışır. Arayüz tarayıcının dilini izler: Türkçe, İngilizce, Almanca, İspanyolca ve Fransızca.

[English README](README.md)

## Özellikler

- **Arama:** tüm pencerelerdeki sekmeleri başlık veya adrese göre bulur. Büyük/küçük harf ve aksan farkını yok sayar (`istanbul` yazınca `İstanbul` bulunur). `Enter` ilk sonucu açar, ok tuşları sonuçlarda gezer, × veya `Delete` sekmeyi kapatır. Üstte kaç sekme ve pencere açık olduğu görünür.
- **Kaydedilenler:** tek sekmeyi, bütün grubu veya penceredeki tüm sekmeleri kaydeder, sonra aynı ad ve renkle sekme grubu olarak geri açar. Yalnız parola içermeyen `http`/`https` adresleri kaydedilir. Silme ikinci basışla onaylanır. Bozuk bir kayıt diğerlerini gizlemez.
- **Ekran görüntüsü:** bulunduğun sekmenin tamamının (en üstten en alta) ya da yalnız görünen alanın görüntüsünü alır; PNG olarak ya da uzun sayfalarda da net kalan A4 PDF olarak kaydeder veya kopyalar. Yalnız düğmeye bastığında çalışır, sayfayı bulduğu gibi bırakır, görüntü cihazından çıkmaz.
- **Siteye göre grupla:** aynı penceredeki aynı sitenin gruplanmamış sekmelerini adlı bir gruba toplar. Sitenin zaten bir grubu varsa sekmeler o gruba eklenir, aynı sitenin tekrar eden grupları birleştirilir; sizin kendi adınızı verdiğiniz gruplara dokunulmaz. Var olan gruplar gerçek ad ve renkleriyle listelenir, tek tek ayrılabilir. Sabitlenmiş sekmeler gruplanmaz.
- **Yer işaretleri (isteğe bağlı):** site gruplarını yer işaretleri çubuğundaki bir klasöre kopyalar. Varsayılan kapalı; izni yalnız açtığında ister. Yer işareti silmez, iki kez çalıştırınca hiçbir şeyi iki kez eklemez.
- **Yinelenen sekmeler:** aynı adresteki kopyaları bulup fazlasını kapatır. Etkin ve sabitlenmiş sekmeler her zaman korunur.
- **Etkin olmayan sekmeler:** N gündür (1-3650) kullanmadığın sekmeleri bulur, onaylayınca kapatır. Etkin, sabitlenmiş ve ses çalan sekmeler asla kapatılmaz. Tarayıcı kapandığını doğrulamadan başarı bildirilmez.

Klavye: `Alt+Shift+K` (macOS: `Option+Shift+K`) pencereyi açar. Değiştirmek için `chrome://extensions/shortcuts` veya Firefox'ta `about:addons` → dişli → *Manage Extension Shortcuts*. Pencere açıkken `Ctrl+K` / `⌘K` aramaya odaklanır.

## Kurulum

Adım adım ekip rehberi: [docs/TEAM-INSTALL.html](docs/TEAM-INSTALL.html) (her ZIP'in içinde de var).

Kaynaktan derleme:

```bash
npm ci
npm run build   # dist/chromium, dist/firefox ve ZIP'ler
```

## İzinler

| İzin | Neden |
| --- | --- |
| `tabs` | Arama, kopya, eski sekme ve gruplama için sekme başlık ve adreslerini okumak; seçtiğin sekmeyi açmak, öne almak, kapatmak. |
| `tabGroups` | Sekme grubu oluşturmak, adlandırmak, renklendirmek, ayırmak. |
| `storage` | Kaydettiğin sekme ve grupları tarayıcı profilinde tutmak. |
| `activeTab` | Pencereyi açtığın sekmenin görüntüsünü almak; yalnız ekran görüntüsü düğmesine bastığında. |
| `scripting` | Tüm sayfa görüntüsü için yalnız o sekmeyi kaydırmak ve sonra eski haline getirmek. |
| `bookmarks` (isteğe bağlı) | Yalnız "Grupları Yer İşaretleri çubuğuna da kopyala" açıldığında. |

Ağ isteği, uzak kod, kendiliğinden çalışan içerik betiği yok. Chromium'daki küçük arka plan işçisi (`src/background.js`) hiçbir şey okumaz ve saklamaz; yalnızca siz sekmelerinizi kullanırken pencerenin hızlı açılmasını sağlar. Ayrıntı: [PRIVACY.md](PRIVACY.md).

## Geliştirme

```bash
npm ci
npm run check   # lint + birim testleri (kapsam eşikli) + gerçek Chromium testleri
```

## Lisans

[MIT](LICENSE)
