import { SUPPORTED_LOCALES, type SupportedLocale } from '@gekichumai/api-contract'

/**
 * The card's words in every language, written into the pass as `<locale>.lproj/pass.strings`; Wallet picks the
 * device's. `pass.json` holds the English text, which is also the key, so a device with none of these languages shows
 * English. The terms are those of the iOS app and its glossary (dxrating-ios `docs/localization/`).
 */
export const CARD_STRINGS = {
  'DXRating player card': {
    ja: 'DXRatingプレイヤーカード',
    ko: 'DXRating 플레이어 카드',
    'zh-Hans': 'DXRating 玩家卡',
    'zh-Hant': 'DXRating 玩家卡',
    ms: 'Kad pemain DXRating',
    id: 'Kartu pemain DXRating',
    fil: 'DXRating player card',
    vi: 'Thẻ người chơi DXRating',
    th: 'การ์ดผู้เล่น DXRating',
    my: 'DXRating player card',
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
    ja: '更新日時',
    ko: '업데이트 일시',
    'zh-Hans': '更新时间',
    'zh-Hant': '更新時間',
    ms: 'Dikemas kini',
    id: 'Diperbarui',
    fil: 'Na-update',
    vi: 'Ngày cập nhật',
    th: 'วันที่อัปเดต',
    my: 'အပ်ဒိတ်လုပ်ချိန်',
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
  'Made in the DXRating app from the scores and details you entered or imported. It is not an official card, and it updates when your Rating changes in the app.':
    {
      ja: 'DXRatingアプリで、入力またはインポートしたスコアと情報から作成したカードです。公式のカードではありません。アプリでRatingが変わると更新されます。',
      ko: 'DXRating 앱에서 직접 입력하거나 가져온 스코어와 정보로 만든 카드입니다. 공식 카드가 아니며, 앱에서 레이팅이 바뀌면 업데이트됩니다.',
      'zh-Hans':
        '这张卡由 DXRating App 根据你输入或导入的成绩和资料生成，并非官方卡片。App 中的 Rating 变化后，卡片会随之更新。',
      'zh-Hant':
        '這張卡由 DXRating App 根據你輸入或匯入的成績和資料產生，並非官方卡片。App 中的 Rating 變動後，卡片會隨之更新。',
      ms: 'Dibuat dalam apl DXRating daripada skor dan butiran yang anda masukkan atau import. Ini bukan kad rasmi, dan ia dikemas kini apabila Rating anda berubah dalam apl.',
      id: 'Dibuat di aplikasi DXRating dari skor dan detail yang kamu masukkan atau impor. Ini bukan kartu resmi, dan akan diperbarui saat Rating-mu berubah di aplikasi.',
      fil: 'Ginawa sa DXRating app mula sa mga score at detalyeng inilagay o in-import mo. Hindi ito opisyal na card, at nag-a-update ito kapag nagbago ang Rating mo sa app.',
      vi: 'Được tạo trong ứng dụng DXRating từ điểm và thông tin bạn đã nhập. Đây không phải là thẻ chính thức và sẽ được cập nhật khi Rating của bạn thay đổi trong ứng dụng.',
      th: 'สร้างในแอป DXRating จากสกอร์และข้อมูลที่คุณกรอกหรือนำเข้า ไม่ใช่การ์ดทางการ และจะอัปเดตเมื่อเรตติ้งของคุณในแอปเปลี่ยน',
      my: 'သင် ထည့်သွင်း သို့မဟုတ် တင်သွင်းခဲ့သော score နှင့် အချက်အလက်များဖြင့် DXRating app တွင် ပြုလုပ်ထားပါသည်။ တရားဝင် card မဟုတ်ပါ။ App ထဲတွင် Rating ပြောင်းလဲသည့်အခါ အပ်ဒိတ်ဖြစ်ပါမည်။',
    },
} as const satisfies Record<string, Record<Exclude<SupportedLocale, 'en'>, string>>

export type CardText = keyof typeof CARD_STRINGS

const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`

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