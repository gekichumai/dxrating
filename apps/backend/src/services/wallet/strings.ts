import { SUPPORTED_LOCALES, type SupportedLocale } from '@gekichumai/api-contract'

/**
 * The card's words in every language, written into the pass as `<locale>.lproj/pass.strings`; Wallet picks the
 * device's. `pass.json` holds the English text, which is also the key, so a device with none of these languages shows
 * English. The words are those of the iOS app's screens, including its short server names.
 */
export const CARD_STRINGS = {
  'Unofficial DXRating summary': {
    ja: 'DXRatingの非公式サマリー',
    ko: 'DXRating 비공식 요약',
    'zh-Hans': 'DXRating 非官方摘要',
    'zh-Hant': 'DXRating 非官方摘要',
    ms: 'Ringkasan tidak rasmi DXRating',
    id: 'Ringkasan tidak resmi DXRating',
    fil: 'Hindi opisyal na buod ng DXRating',
    vi: 'Bản tóm tắt không chính thức của DXRating',
    th: 'สรุปข้อมูลจาก DXRating (ไม่เป็นทางการ)',
    my: 'DXRating ၏ တရားဝင်မဟုတ်သော အကျဉ်းချုပ်',
  },
  Rating: {
    ja: 'Rating',
    ko: '레이팅',
    'zh-Hans': 'Rating',
    'zh-Hant': 'Rating',
    ms: 'Rating',
    id: 'Rating',
    fil: 'Rating',
    vi: 'Rating',
    th: 'เรตติ้ง',
    my: 'Rating',
  },
  Server: {
    ja: 'サーバー',
    ko: '서버',
    'zh-Hans': '服务器',
    'zh-Hant': '伺服器',
    ms: 'Pelayan',
    id: 'Server',
    fil: 'Server',
    vi: 'Server',
    th: 'เซิร์ฟเวอร์',
    my: 'Server',
  },
  Japan: {
    ja: '日本',
    ko: '일본',
    'zh-Hans': '日服',
    'zh-Hant': '日本',
    ms: 'Jepun',
    id: 'Jepang',
    fil: 'Japan',
    vi: 'Nhật Bản',
    th: 'ญี่ปุ่น',
    my: 'ဂျပန်',
  },
  International: {
    ja: '海外',
    ko: '해외',
    'zh-Hans': '国际服',
    'zh-Hant': '海外',
    ms: 'Antarabangsa',
    id: 'Internasional',
    fil: 'International',
    vi: 'Quốc tế',
    th: 'International',
    my: 'International',
  },
  China: {
    ja: '中国',
    ko: '중국',
    'zh-Hans': '国服',
    'zh-Hant': '中國',
    ms: 'China',
    id: 'Tiongkok',
    fil: 'China',
    vi: 'Trung Quốc',
    th: 'จีน',
    my: 'တရုတ်',
  },
  'Player name': {
    ja: 'プレイヤー名',
    ko: '플레이어 이름',
    'zh-Hans': '玩家名称',
    'zh-Hant': '玩家名稱',
    ms: 'Nama pemain',
    id: 'Nama pemain',
    fil: 'Pangalan ng player',
    vi: 'Tên người chơi',
    th: 'ชื่อผู้เล่น',
    my: 'ကစားသမားအမည်',
  },
  Dan: {
    ja: '段位',
    ko: '단위',
    'zh-Hans': '段位',
    'zh-Hant': '段位',
    ms: 'Dan',
    id: 'Dan',
    fil: 'Dan',
    vi: 'Dan',
    th: 'Dan',
    my: 'Dan',
  },
  Class: {
    ja: 'クラス',
    ko: '클래스',
    'zh-Hans': 'Class',
    'zh-Hant': 'Class',
    ms: 'Class',
    id: 'Class',
    fil: 'Class',
    vi: 'Class',
    th: 'Class',
    my: 'Class',
  },
  'Friend code': {
    ja: 'フレンドコード',
    ko: '친구 코드',
    'zh-Hans': '好友码',
    'zh-Hant': '好友代碼',
    ms: 'Kod rakan',
    id: 'Kode teman',
    fil: 'Friend code',
    vi: 'Mã bạn bè',
    th: 'รหัสเพื่อน',
    my: 'Friend code',
  },
  Updated: {
    ja: '更新日',
    ko: '업데이트',
    'zh-Hans': '更新日期',
    'zh-Hant': '更新日期',
    ms: 'Dikemas kini',
    id: 'Diperbarui',
    fil: 'Na-update',
    vi: 'Cập nhật',
    th: 'อัปเดต',
    my: 'အပ်ဒိတ်',
  },
  'About this card': {
    ja: 'このカードについて',
    ko: '이 카드에 대해',
    'zh-Hans': '关于这张卡',
    'zh-Hant': '關於這張卡',
    ms: 'Tentang kad ini',
    id: 'Tentang kartu ini',
    fil: 'Tungkol sa card na ito',
    vi: 'Về thẻ này',
    th: 'เกี่ยวกับการ์ดนี้',
    my: 'ဤ card အကြောင်း',
  },
  'An unofficial summary of the scores and details you entered or imported in the DXRating app, as of the date shown. It can’t be used to pay, enter an arcade or prove who you are. It updates when your Rating changes in the app.':
    {
      ja: 'DXRatingアプリで入力またはインポートしたスコアと情報の、表示日時点の非公式サマリーです。支払い、入場、本人確認には使えません。アプリでRatingが変わると更新されます。',
      ko: 'DXRating 앱에 입력하거나 가져온 스코어와 정보를 표시된 날짜 기준으로 정리한 비공식 요약입니다. 결제, 입장, 본인 확인에는 사용할 수 없습니다. 앱에서 레이팅이 바뀌면 업데이트됩니다.',
      'zh-Hans':
        '根据你在 DXRating App 中输入或导入的成绩和资料生成的非官方摘要，内容截至所示日期。不能用于支付、入场或身份验证。App 中的 Rating 变化后，卡片会随之更新。',
      'zh-Hant':
        '根據你在 DXRating App 中輸入或匯入的成績和資料產生的非官方摘要，內容截至所示日期。不能用於付款、入場或身分驗證。App 中的 Rating 變動後，卡片會隨之更新。',
      ms: 'Ringkasan tidak rasmi skor dan butiran yang anda masukkan atau import dalam apl DXRating, setakat tarikh yang dipaparkan. Ia tidak boleh digunakan untuk membayar, memasuki arked atau membuktikan identiti anda. Ia dikemas kini apabila Rating anda berubah dalam apl.',
      id: 'Ringkasan tidak resmi dari skor dan detail yang kamu masukkan atau impor di aplikasi DXRating, per tanggal yang ditampilkan. Tidak bisa dipakai untuk membayar, masuk arcade, atau membuktikan identitasmu. Kartu ini diperbarui saat Rating-mu berubah di aplikasi.',
      fil: 'Hindi opisyal na buod ng mga score at detalyeng inilagay o in-import mo sa DXRating app, ayon sa petsang nakasulat. Hindi ito magagamit sa pagbabayad, pagpasok sa arcade o pagpapatunay kung sino ka. Nag-a-update ito kapag nagbago ang Rating mo sa app.',
      vi: 'Bản tóm tắt không chính thức về điểm và thông tin bạn đã nhập trong ứng dụng DXRating, tính đến ngày hiển thị. Không dùng được để thanh toán, vào arcade hay xác minh danh tính. Thẻ được cập nhật khi Rating của bạn thay đổi trong ứng dụng.',
      th: 'สรุปสกอร์และข้อมูลที่คุณกรอกหรือนำเข้าในแอป DXRating อย่างไม่เป็นทางการ ณ วันที่ที่แสดง ใช้ชำระเงิน เข้าอาร์เคด หรือยืนยันตัวตนไม่ได้ การ์ดจะอัปเดตเมื่อเรตติ้งของคุณในแอปเปลี่ยน',
      my: 'DXRating app တွင် သင် ထည့်သွင်း သို့မဟုတ် တင်သွင်းခဲ့သော score နှင့် အချက်အလက်များ၏ တရားဝင်မဟုတ်သော အကျဉ်းချုပ်ဖြစ်ပြီး ပြထားသည့် ရက်စွဲအထိ ဖြစ်ပါသည်။ ငွေပေးချေရန်၊ arcade သို့ ဝင်ရန် သို့မဟုတ် သင်မည်သူဖြစ်ကြောင်း သက်သေပြရန် အသုံးပြု၍ မရပါ။ App ထဲတွင် Rating ပြောင်းလဲသည့်အခါ အပ်ဒိတ်ဖြစ်ပါမည်။',
    },
} as const satisfies Record<string, Record<Exclude<SupportedLocale, 'en'>, string>>

export type CardText = keyof typeof CARD_STRINGS

/** The player's own text as a field value. Wallet looks every value up in `pass.strings`: a player named "Class" would
 * be translated, so a word joiner, which shows as nothing, keeps such a name from matching. */
export const verbatim = (text: string): string => (Object.hasOwn(CARD_STRINGS, text) ? `${text}\u2060` : text)

const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`

/** Encode a `pass.strings` file as UTF-16LE with BOM, as required by Apple Wallet for localized strings files. */
export const encodePassStrings = (text: string): Uint8Array => {
  const body = Buffer.from(text, 'utf16le')
  const bom = Buffer.from([0xff, 0xfe])
  return new Uint8Array(Buffer.concat([bom, body]))
}

/** `en.lproj/pass.strings` and one for every other language */
export const cardStringFiles = (): Record<string, string> =>
  Object.fromEntries(
    SUPPORTED_LOCALES.map((locale) => [
      `${locale}.lproj/pass.strings`,
      Object.entries(CARD_STRINGS)
        .map(([key, text]) => `${quote(key)} = ${quote(locale === 'en' ? key : text[locale])};\n`)
        .join(''),
    ]),
  )