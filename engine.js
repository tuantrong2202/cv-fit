// CV Fit offline engine: matches a CV to the 300 job posts, reads a JD, builds and tailors a CV. No AI, no network.
// "Training" = learned from jobs.js when this module loads (~50 ms): IDF weight of each skill concept + a Naive Bayes
// field classifier. train.mjs measures it (5-fold cross-validation). Same rubric as the AI agent: skills 40, field 25,
// experience 20, language 15.
import JOBS from './jobs.js';
import { parseCV, toMD, jobText } from './cv.js';

export const FIELDS = ['Sales & Customer Service', 'Marketing & Communications', 'Finance, Accounting & Banking',
  'HR, Admin & Legal', 'Logistics & Supply Chain'];
export const FIELD_VI = ['Bán hàng & CSKH', 'Marketing & Truyền thông', 'Tài chính, Kế toán & Ngân hàng', 'Nhân sự, Hành chính & Pháp lý', 'Logistics & Chuỗi cung ứng'];

export const norm = (s) => String(s || '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '');

// ---------- skill concepts: one id, EN + VI label, terms in both languages (normalized, no accents; "x*" = prefix) ----------
// act = a 1-4 week action that creates proof of the skill.
const C = (id, en, vi, terms, act, extra = {}) => ({ id, en, vi, terms, act, ...extra });
const GEN = { en: 'Do a 2-week mini project that uses it and add the result to your CV', vi: 'Làm một mini project 2 tuần có dùng kỹ năng này rồi ghi kết quả vào CV' };
export const CONCEPTS = [
  C('excel', 'Excel', 'Excel', ['excel', 'vlookup', 'xlookup', 'sumif*', 'countif*', 'pivot*', 'spreadsheet*', 'bang tinh'],
    { en: 'Practise VLOOKUP, SUMIFS and PivotTable on a real dataset; keep the file as proof (2 weeks)', vi: 'Luyện VLOOKUP, SUMIFS, PivotTable trên một bộ dữ liệu thật, giữ file làm minh chứng (2 tuần)' }, { implies: ['office'] }),
  C('word', 'Word', 'Word', ['word', 'microsoft word', 'ms word', 'soan thao van ban'],
    { en: 'Format a 5-page report in Word with styles, a table of contents and captions', vi: 'Trình bày một báo cáo 5 trang bằng Word có Style, mục lục tự động, chú thích' }, { implies: ['office'] }),
  C('powerpoint', 'PowerPoint', 'PowerPoint', ['powerpoint', 'power point', 'google slide*', 'slide*'],
    { en: 'Build a 10-slide deck for a class project with a clean master layout', vi: 'Làm bộ 10 slide cho một bài nhóm, dùng Slide Master gọn gàng' }, { implies: ['office'] }),
  C('office', 'MS Office', 'Tin học văn phòng', ['tin hoc van phong', 'microsoft office', 'ms office', 'office 365', 'phan mem van phong', 'cong cu van phong', 'tin hoc', 'vi tinh', 'computer skills', 'office computer'],
    { en: 'Get the MOS certificate (Word or Excel), or show one file you made in each tool', vi: 'Thi chứng chỉ MOS (Word hoặc Excel), hoặc có sẵn một file mẫu tự làm cho mỗi công cụ' }),
  C('gws', 'Google Workspace', 'Google Workspace', ['google workspace', 'google doc*', 'google sheet*', 'google drive', 'google form*', 'g suite'],
    { en: 'Run a small team task in Google Sheets + Forms (sign-up form, shared tracker)', vi: 'Tổ chức một việc nhỏ của nhóm bằng Google Forms + Sheets (form đăng ký, bảng theo dõi chung)' }, { implies: ['office'] }),
  C('accounting', 'Accounting', 'Kế toán', ['ke toan', 'accounting', 'accountant', 'bookkeeping', 'hach toan', 'so sach', 'thu chi', 'income and expense*', 'chung tu ke toan', 'general ledger', 'debit', 'credit note'],
    { en: 'Record one month of a real or sample business in a journal and ledger (Excel), then a trial balance', vi: 'Ghi sổ nhật ký chung và sổ cái 1 tháng cho một doanh nghiệp mẫu trên Excel, lập bảng cân đối thử' }),
  C('audit', 'Auditing', 'Kiểm toán', ['kiem toan', 'audit*'], GEN),
  C('accsw', 'Accounting software (MISA)', 'Phần mềm kế toán (MISA)', ['misa', 'phan mem ke toan', 'fast accounting', 'accounting software', 'sap', 'erp'],
    { en: 'Take the free MISA SME practice course and save screenshots of a full month you entered', vi: 'Học khoá thực hành MISA SME miễn phí, chụp lại một tháng chứng từ đã tự nhập' }, { implies: ['accounting'] }),
  C('tax', 'Tax', 'Thuế', ['ke khai thue', 'quyet toan thue', 'bao cao thue', 'thue gtgt', 'thue tncn', 'thue tndn', 'co quan thue', 'tinh thue', 'tax', 'vat'],
    { en: 'Fill in a sample VAT and PIT return from the tax office guide (1 week)', vi: 'Tự làm thử tờ khai thuế GTGT và TNCN mẫu theo hướng dẫn của cơ quan thuế (1 tuần)' }),
  C('invoice', 'Invoices', 'Hoá đơn', ['hoa don', 'invoice*', 'e-invoice'], GEN),
  C('finance', 'Finance', 'Tài chính', ['tai chinh', 'finance', 'financial', 'bao cao tai chinh', 'phan tich tai chinh', 'dong tien', 'cash flow'],
    { en: 'Analyse one listed company’s financial statements (5 ratios) in a 1-page note', vi: 'Phân tích BCTC của một công ty niêm yết (5 chỉ số) trong 1 trang' }),
  C('banking', 'Banking', 'Ngân hàng', ['ngan hang', 'banking', 'tin dung', 'giao dich vien', 'teller'], GEN),
  C('cash', 'Cash handling', 'Thu ngân, quỹ', ['thu ngan', 'cashier', 'tien mat', 'quy tien', 'cash', 'doi soat', 'reconcil*', 'count cash'], GEN),
  C('data', 'Data analysis', 'Phân tích dữ liệu', ['phan tich du lieu', 'xu ly du lieu', 'phan tich so lieu', 'so lieu', 'data', 'du lieu', 'power bi', 'sql', 'tableau', 'dashboard*'],
    { en: 'Clean a public dataset and build a 1-page dashboard (Excel or Power BI) with 3 findings', vi: 'Làm sạch một bộ dữ liệu công khai, dựng dashboard 1 trang (Excel/Power BI) với 3 nhận xét' }),
  C('report', 'Reporting', 'Lập báo cáo', ['bao cao', 'report*'],
    { en: 'Write one weekly report template (numbers + 3 comments) for a club or part-time job', vi: 'Làm mẫu báo cáo tuần (số liệu + 3 nhận xét) cho CLB hoặc việc làm thêm' }),
  C('sales', 'Sales', 'Bán hàng', ['ban hang', 'sales', 'sale', 'telesale*', 'chot don', 'doanh so', 'tu van ban hang', 'phong kinh doanh', 'nhan vien kinh doanh', 'thuc tap sinh kinh doanh', 'sell*', 'selling'],
    { en: 'Sell something real for 2 weeks (club merch, online shop) and record leads and conversions', vi: 'Bán thử một sản phẩm thật 2 tuần (đồ CLB, shop online), ghi lại số khách tiếp cận và chốt được' }),
  C('cs', 'Customer service', 'Chăm sóc khách hàng', ['cham soc khach hang', 'cskh', 'customer service', 'customer care', 'customer*', 'khach hang', 'tu van', 'guest*', 'visitor*'],
    { en: 'Get a part-time front-desk or shop job, or volunteer at an event help desk', vi: 'Làm thêm lễ tân/bán hàng, hoặc tình nguyện ở quầy hỗ trợ của một sự kiện' }),
  C('negotiation', 'Negotiation', 'Đàm phán', ['dam phan', 'negotiat*', 'thuong luong'], GEN),
  C('presentation', 'Presentation', 'Thuyết trình', ['thuyet trinh', 'presentation*', 'presenting', 'public speaking'],
    { en: 'Present a class project and keep the slides + feedback; join a debate or speaking club', vi: 'Thuyết trình một bài nhóm, giữ slide và nhận xét; tham gia CLB tranh biện/thuyết trình' }),
  C('marketing', 'Marketing', 'Marketing', ['marketing', 'tiep thi', 'quang ba', 'brand*', 'thuong hieu', 'campaign*', 'chien dich'],
    { en: 'Plan a small campaign for a club or shop (goal, channel, budget, result) on 1 page', vi: 'Lên kế hoạch một chiến dịch nhỏ cho CLB/shop (mục tiêu, kênh, ngân sách, kết quả) trong 1 trang' }),
  C('social', 'Social media', 'Mạng xã hội', ['social media', 'social', 'mang xa hoi', 'facebook', 'fanpage', 'tiktok', 'instagram', 'youtube', 'zalo', 'kol', 'koc', 'follower*', 'livestream*'],
    { en: 'Run a page for 4 weeks with a posting calendar; report reach and engagement', vi: 'Chạy một page 4 tuần theo lịch đăng; báo cáo reach và tương tác' }, { implies: ['marketing'] }),
  C('content', 'Content writing', 'Viết nội dung', ['content', 'viet bai', 'viet noi dung', 'copywrit*', 'bien tap', 'ky nang viet', 'writing', 'wrote', 'write', 'blog*', 'post*'],
    { en: 'Publish 8 posts in 4 weeks on one topic; keep links as a portfolio', vi: 'Đăng 8 bài trong 4 tuần về một chủ đề; lưu link làm portfolio' }),
  C('seo', 'SEO & Ads', 'SEO & Quảng cáo', ['seo', 'google ads', 'facebook ads', 'chay quang cao', 'quang cao', 'ads', 'performance marketing'],
    { en: 'Finish the free Google Ads or Meta Blueprint course and get the certificate', vi: 'Học khoá Google Ads hoặc Meta Blueprint miễn phí và lấy chứng chỉ' }, { implies: ['marketing'] }),
  C('analytics', 'Google Analytics', 'Google Analytics', ['google analytics', 'analytics', 'ga4'],
    { en: 'Get the free Google Analytics certificate (Skillshop)', vi: 'Lấy chứng chỉ Google Analytics miễn phí (Skillshop)' }, { implies: ['data'] }),
  C('canva', 'Canva', 'Canva', ['canva'],
    { en: 'Make 5 social posts in Canva with one consistent style; save them as a portfolio', vi: 'Thiết kế 5 bài đăng bằng Canva theo một phong cách thống nhất, lưu làm portfolio' }, { implies: ['design'] }),
  C('adobe', 'Photoshop / Illustrator', 'Photoshop / Illustrator', ['photoshop', 'illustrator', 'adobe', 'indesign', 'lightroom', 'ai/ps'],
    { en: 'Follow a 2-week Photoshop or Illustrator course and finish 3 designs', vi: 'Học Photoshop/Illustrator 2 tuần và hoàn thành 3 thiết kế' }, { implies: ['design'] }),
  C('figma', 'Figma', 'Figma', ['figma'], GEN, { implies: ['design'] }),
  C('design', 'Graphic design', 'Thiết kế', ['thiet ke', 'design*', 'do hoa', 'graphic*'],
    { en: 'Build a small portfolio (5 designs) on Behance or a Google Drive folder', vi: 'Làm portfolio nhỏ (5 thiết kế) trên Behance hoặc thư mục Google Drive' }),
  C('capcut', 'CapCut', 'CapCut', ['capcut'], { en: 'Edit 3 short videos in CapCut and post them', vi: 'Dựng 3 video ngắn bằng CapCut và đăng lên' }, { implies: ['video'] }),
  C('video', 'Video editing', 'Quay dựng video', ['premiere', 'final cut', 'davinci', 'after effect*', 'dung video', 'dung phim', 'quay phim', 'quay dung', 'edit video', 'video edit*', 'camera', 'video*'],
    { en: 'Shoot and edit one 60-second video for a club; keep the link', vi: 'Quay và dựng một video 60 giây cho CLB; giữ link làm minh chứng' }),
  C('ai', 'AI tools (ChatGPT…)', 'Công cụ AI (ChatGPT…)', ['chatgpt', 'chat gpt', 'gemini', 'copilot', 'claude', 'midjourney', 'cong cu ai', 'tri tue nhan tao', 'artificial intelligence', 'generative ai', 'ai tool*'],
    { en: 'Use ChatGPT or Gemini for one real task and write down the prompt, the output and what you fixed', vi: 'Dùng ChatGPT/Gemini cho một việc thật, ghi lại prompt, kết quả và chỗ mình đã sửa' }, { raw: /\bAI\b/ }),
  C('pm', 'Project tools (Notion, Trello)', 'Công cụ quản lý dự án', ['notion', 'trello', 'jira', 'asana', 'quan ly du an', 'project management'], GEN),
  C('logistics', 'Logistics', 'Logistics', ['logistic*', 'van tai', 'van chuyen', 'giao nhan', 'shipping', 'freight', 'forward*', 'giao hang', 'delivery'],
    { en: 'Take a free logistics basics course (e.g. FIATA/VLA intro) and map one real shipment flow', vi: 'Học khoá nhập môn logistics miễn phí và vẽ lại quy trình một lô hàng thật' }),
  C('supply', 'Supply chain & purchasing', 'Chuỗi cung ứng, mua hàng', ['chuoi cung ung', 'supply chain', 'mua hang', 'purchas*', 'procurement', 'cung ung', 'nha cung cap', 'supplier*', 'merchandis*'], GEN),
  C('xnk', 'Import-export & customs', 'Xuất nhập khẩu, hải quan', ['xuat nhap khau', 'xnk', 'import*', 'export*', 'hai quan', 'customs', 'incoterm*', 'chung tu xuat nhap khau', 'bill of lading', 'international business', 'kinh doanh quoc te', 'thuong mai quoc te', 'international trade'],
    { en: 'Learn Incoterms 2020 and the main export documents (invoice, packing list, B/L, C/O) with one sample set', vi: 'Học Incoterms 2020 và bộ chứng từ xuất khẩu (invoice, packing list, B/L, C/O) qua một bộ mẫu' }),
  C('warehouse', 'Warehouse & inventory', 'Kho, tồn kho', ['quan ly kho', 'thu kho', 'kho hang', 'ton kho', 'nhap kho', 'xuat kho', 'xuat nhap ton', 'warehouse', 'inventory', 'stock'],
    { en: 'Build a stock in/out/balance tracker in Excel for a small shop', vi: 'Làm file Excel theo dõi nhập–xuất–tồn cho một cửa hàng nhỏ' }),
  C('hr', 'HR', 'Nhân sự', ['nhan su', 'human resource*', 'hr', 'c&b', 'cham cong', 'payroll', 'tinh luong', 'bao hiem xa hoi', 'dao tao noi bo'],
    { en: 'Join a club’s HR team (onboarding, attendance) or do the free HR basics course', vi: 'Vào ban nhân sự của CLB (đón thành viên mới, chấm công) hoặc học khoá HR cơ bản miễn phí' }),
  C('recruit', 'Recruitment', 'Tuyển dụng', ['tuyen dung', 'recruit*', 'sang loc', 'phong van', 'headhunt*', 'talent acquisition', 'screen cv'], GEN, { implies: ['hr'] }),
  C('admin', 'Admin & documents', 'Hành chính, hồ sơ', ['hanh chinh', 'admin*', 'van thu', 'luu tru', 'quan ly ho so', 'sap xep ho so', 'paperwork', 'document*', 'filing', 'nhap lieu', 'data entry', 'van phong pham'], GEN),
  C('legal', 'Legal', 'Pháp lý', ['phap ly', 'phap che', 'phap luat', 'luat su', 'nganh luat', 'luat kinh te', 'legal', 'law', 'hop dong lao dong'], GEN),
  C('event', 'Events', 'Sự kiện', ['su kien', 'event*', 'to chuc chuong trinh'], GEN),
  C('research', 'Market research', 'Nghiên cứu thị trường', ['nghien cuu thi truong', 'market research', 'khao sat', 'survey*', 'research*', 'doi thu canh tranh', 'competitor*', 'xu huong thi truong', 'thu thap thong tin'], GEN),
  C('ecom', 'E-commerce', 'Thương mại điện tử', ['thuong mai dien tu', 'tmdt', 'shopee', 'lazada', 'tiki', 'e-commerce', 'ecommerce', 'online shop'], GEN),
  C('it', 'IT & networks', 'CNTT, mạng', ['mang may tinh', 'tcp/ip', 'network*', 'phan cung', 'hardware', 'html', 'css', 'helpdesk', 'it support'], GEN),
  // soft skills: count less (weight 0.4)
  C('careful', 'Careful, detail-oriented', 'Cẩn thận, tỉ mỉ', ['can than', 'ti mi', 'chin chu', 'chinh chu', 'careful', 'detail-oriented', 'detail oriented', 'attention to detail', 'meticulous'], null, { soft: true }),
  C('honest', 'Honest', 'Trung thực', ['trung thuc', 'honest*', 'integrity'], null, { soft: true }),
  C('hardwork', 'Hard-working', 'Chăm chỉ', ['cham chi', 'chiu kho', 'sieng nang', 'hard-working', 'hardworking', 'hard working', 'diligent'], null, { soft: true }),
  C('proactive', 'Proactive', 'Chủ động', ['chu dong', 'proactive', 'initiative'], null, { soft: true }),
  C('eager', 'Eager to learn', 'Ham học hỏi', ['ham hoc hoi', 'ham hoc', 'cau tien', 'tu hoc', 'eager to learn', 'likes learning', 'love learning', 'loves learning', 'quick learner', 'learning new'], null, { soft: true }),
  C('team', 'Teamwork', 'Làm việc nhóm', ['lam viec nhom', 'teamwork', 'team work', 'team player', 'in a team', 'hop tac', 'collaborat*'], null, { soft: true }),
  C('comm', 'Communication', 'Giao tiếp', ['giao tiep', 'communicat*', 'talking with people', 'friendly', 'hoa dong', 'than thien', 'sociable'], null, { soft: true }),
  C('responsible', 'Responsible', 'Trách nhiệm', ['trach nhiem', 'responsib*', 'accountab*', 'reliable'], null, { soft: true }),
  C('pressure', 'Works under pressure', 'Chịu áp lực', ['ap luc', 'pressure', 'deadline*'], null, { soft: true }),
  C('creative', 'Creative', 'Sáng tạo', ['sang tao', 'creativ*', 'y tuong', 'ideas'], null, { soft: true }),
  C('energetic', 'Energetic, quick', 'Nhanh nhẹn, năng động', ['nhanh nhen', 'nang dong', 'nhiet tinh', 'energetic', 'dynamic', 'enthusias*'], null, { soft: true }),
  C('logic', 'Logical thinking', 'Tư duy logic', ['tu duy logic', 'logical', 'analytical', 'tu duy phan tich'], null, { soft: true }),
  C('time', 'Time management', 'Quản lý thời gian', ['quan ly thoi gian', 'time management', 'meets deadlines', 'on time'], null, { soft: true }),
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
for (const c of CONCEPTS) c.re = new RegExp(`(?<![a-z0-9])(?:${c.terms.map((t) => t.endsWith('*') ? esc(t.slice(0, -1)) : esc(t) + '(?![a-z0-9])').join('|')})`);
export const CONCEPT = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));

export function concepts(text) {
  const n = norm(text).replace(/sales reports?/g, 'report'), found = new Set(); // "sales report" is reporting, not selling
  for (const c of CONCEPTS) if (c.re.test(n) || c.raw?.test(text)) found.add(c.id);
  for (const id of [...found]) for (const i of CONCEPT[id].implies || []) found.add(i);
  return found;
}

// ---------- languages ----------
export const LANGS = {
  en: { en: 'English', vi: 'Tiếng Anh', re: /tieng anh|english|ielts|toeic|toefl|anh van|cambridge/ },
  zh: { en: 'Chinese', vi: 'Tiếng Trung', re: /tieng trung|tieng hoa|chinese|mandarin|hsk/ },
  ja: { en: 'Japanese', vi: 'Tiếng Nhật', re: /tieng nhat|japanese|jlpt/ },
  ko: { en: 'Korean', vi: 'Tiếng Hàn', re: /tieng han|korean|topik/ },
  de: { en: 'German', vi: 'Tiếng Đức', re: /tieng duc|german/ },
  fr: { en: 'French', vi: 'Tiếng Pháp', re: /tieng phap|french/ },
  es: { en: 'Spanish', vi: 'Tiếng Tây Ban Nha', re: /tieng tay ban nha|spanish/ },
  it: { en: 'Italian', vi: 'Tiếng Ý', re: /tieng y(?![a-z])|italian/ },
};
const OPTIONAL = /loi the|uu tien|preferred|advantage|a plus|is a plus|bonus|khong bat buoc/;

// CV languages with a 0-1 level and the CV's own words for it ("IELTS 6.5")
function cvLangs(text) {
  const out = {}, n = norm(text);
  for (const [k, L] of Object.entries(LANGS)) {
    if (!L.re.test(n)) continue;
    let level = 0.6, label = '';
    if (k === 'en') {
      const ie = n.match(/ielts[^0-9]{0,12}(\d(?:[.,]\d)?)/), to = n.match(/toeic[^0-9]{0,12}(\d{3})/), cefr = n.match(/(?<![a-z0-9])(a1|a2|b1|b2|c1|c2)(?![a-z0-9])/);
      if (ie) level = +ie[1].replace(',', '.') >= 6 ? 1 : +ie[1].replace(',', '.') >= 5 ? 0.75 : 0.5;
      else if (to) level = +to[1] >= 650 ? 1 : +to[1] >= 450 ? 0.75 : 0.5;
      else if (cefr) level = { a1: 0.3, a2: 0.4, b1: 0.6, b2: 0.85, c1: 1, c2: 1 }[cefr[1]];
      else if (/fluent|proficient|thanh thao|tot|good|advanced|luu loat/.test(n)) level = 0.9;
      else if (/basic|co ban|beginner/.test(n)) level = 0.4;
      label = text.match(/IELTS[^0-9]{0,12}\d(?:[.,]\d)?|TOEIC[^0-9]{0,12}\d{3}|\b[ABC][12]\b/i)?.[0] || '';
    }
    out[k] = { level, label };
  }
  return out;
}

// ---------- experience ----------
const MON = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|thang';
const D = `(?:(?:0?[1-9]|1[0-2])[/.-](?:19|20)\\d{2}|(?:${MON})[a-z]*\\.?\\s*\\d{0,2},?\\s*(?:19|20)\\d{2}|(?:19|20)\\d{2})`;
const END = `(?:${D}|now|present|current|nay|hien tai|hien nay|today)`;
export const RANGE = new RegExp(`(${D})\\s*(?:-|–|—|to|den|đến)\\s*(${END})`, 'gi');
const ym = (s) => {
  const n = norm(s), y = n.match(/(19|20)\d{2}/), m = n.match(/^(0?[1-9]|1[0-2])[/.-]/);
  if (!y) { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); }
  const mi = m ? +m[1] - 1 : (() => { const w = n.match(new RegExp(MON.replace('|thang', ''))); return w ? MON.split('|').indexOf(w[0]) % 12 : 0; })();
  return +y[0] * 12 + mi;
};
function experience(text) {
  const n = norm(text);
  let entries = 0, months = 0;
  for (const m of n.matchAll(RANGE)) { entries++; months += Math.max(1, Math.min(60, ym(m[2]) - ym(m[1]) + 1)); }
  entries += (n.match(/\((?![^)]*(?:-|–|den))[^)]*(?:19|20)\d{2}[^)]*\)/g) || []).length; // "(one day, 2025)"
  if (/(?<![a-z])(projects?|du an)(?![a-z])/.test(n)) entries++;
  const heads = (String(text).match(/^### /gm) || []).length; // CV Markdown: one ### per entry, minus the school
  if (heads) entries = Math.max(entries, heads - (/^## (education|học vấn)/im.test(text) ? 1 : 0));
  return { entries, months };
}
const needMonths = (s) => {
  const n = norm(s);
  if (/khong yeu cau|no experience|chua co kinh nghiem|khong can kinh nghiem/.test(n)) return 0;
  for (const sent of n.split(/[.;\n]/)) {
    if (!/kinh nghiem|experience/.test(sent) || OPTIONAL.test(sent)) continue;
    const y = sent.match(/(\d+(?:[.,]5)?)\s*(?:\+\s*)?(?:nam|year)/), mo = sent.match(/(\d+)\s*(?:thang|month)/);
    if (y) return Math.round(+y[1].replace(',', '.') * 12);
    if (mo) return +mo[1];
  }
  return 0;
};

// ---------- Naive Bayes field classifier (tokens + concept ids, so English CVs map onto Vietnamese posts) ----------
const STOP = new Set('va cua cac co cho la trong voi duoc nhung mot khi tai theo de tu ve nay den hoac cung the khac nhu neu da se the and the of to in for a an with on at or is are be as by from your you we our will can has have this that it'.split(' '));
export function tokens(text) {
  const w = norm(text).split(/[^a-z0-9+#]+/).filter((t) => t.length > 1 && !STOP.has(t));
  const out = [...w];
  for (let i = 1; i < w.length; i++) out.push(w[i - 1] + '_' + w[i]);
  for (const c of concepts(text)) out.push('c:' + c, 'c:' + c);
  return out;
}
const jobDoc = (j) => [j.job_title, j.job_title, j.technical_skills, j.qualifications, j.requirements, j.description].join('\n');

export function trainNB(jobs) {
  const count = {}, total = {}, docs = {}, vocab = new Set();
  for (const f of FIELDS) { count[f] = new Map(); total[f] = 0; docs[f] = 0; }
  for (const j of jobs) {
    docs[j.field]++;
    for (const t of tokens(jobDoc(j))) { count[j.field].set(t, (count[j.field].get(t) || 0) + 1); total[j.field]++; vocab.add(t); }
  }
  return { count, total, docs, V: vocab.size, N: jobs.length };
}
// P(field | text), tempered so a long CV does not give 0/1 answers
export function classify(nb, text) {
  const toks = tokens(text).filter((t) => FIELDS.some((f) => nb.count[f].has(t)));
  const T = Math.max(1, Math.sqrt(toks.length));
  const logp = FIELDS.map((f) => (Math.log(nb.docs[f] / nb.N) + toks.reduce((s, t) => s + Math.log(((nb.count[f].get(t) || 0) + 1) / (nb.total[f] + nb.V)), 0)) / T);
  const mx = Math.max(...logp), e = logp.map((l) => Math.exp(l - mx)), z = e.reduce((a, b) => a + b, 0);
  return Object.fromEntries(FIELDS.map((f, i) => [f, e[i] / z]));
}

// ---------- the model, learned from the 300 posts ----------
const NB = trainNB(JOBS);
// A job post or a pasted JD becomes a profile: concept -> weight = IDF x where it appears
// (title or skills list 1.5, requirements 1, job description 0.5, benefits 0; soft skills 0.4). Same profile, same scoring.
const H_SKILL = /^\W*(technical skills|skills|ky nang chuyen mon|ky nang|ky nang can co)/, H_REQ = /^\W*(requirements?|qualifications?|yeu cau|tieu chuan|ung vien|who you are|what we need|must have|can co|languages?)/;
const H_DESC = /^\W*(description|job description|mo ta|nhiem vu|responsibilit|cong viec|what you will do|duties|contract)/, H_BEN = /^\W*(benefits?|quyen loi|phuc loi|che do|why join|we offer|dia diem|thoi gian lam viec)/;
function profile(text) {
  const factor = new Map();
  let mode = 1;
  String(text).split('\n').forEach((line, i) => {
    const n = norm(line);
    if (i === 0 || H_SKILL.test(n)) mode = 1.5; else if (H_REQ.test(n)) mode = 1; else if (H_DESC.test(n)) mode = 0.5; else if (H_BEN.test(n)) mode = 0;
    if (mode) for (const id of concepts(line)) factor.set(id, Math.max(factor.get(id) || 0, mode));
    if (i === 0) mode = 1;
  });
  return factor;
}
const FACTORS = JOBS.map((j) => profile(jobText(j)));
const DF = Object.fromEntries(CONCEPTS.map((c) => [c.id, 0]));
for (const f of FACTORS) for (const id of f.keys()) DF[id]++;
export const IDF = Object.fromEntries(Object.entries(DF).map(([id, df]) => [id, Math.log((JOBS.length + 1) / (df + 1)) + 1]));
const weigh = (factor) => new Map([...factor].map(([id, f]) => [id, IDF[id] * (CONCEPT[id].soft ? 0.4 : f)]));

const jobLangs = (j) => String(j.languages_required).split(',').map(norm).flatMap((l) => Object.entries(LANGS).filter(([, L]) => L.re.test(l)).map(([k]) => k));
const PROFILES = JOBS.map((j, i) => ({ job: j, field: j.field, need: needMonths(j.experience_required), langs: [...new Set(jobLangs(j))], concepts: weigh(FACTORS[i]) }));

export function jdProfile(text) {
  const t = String(text), langs = new Set();
  for (const sent of norm(t).split(/[.;\n•]/)) if (!OPTIONAL.test(sent)) for (const [k, L] of Object.entries(LANGS)) if (L.re.test(sent)) langs.add(k);
  const fp = classify(NB, t), field = FIELDS.reduce((a, b) => (fp[a] >= fp[b] ? a : b));
  return { title: t.trim().split('\n')[0].slice(0, 120), field, fieldP: fp, need: needMonths(t), langs: [...langs], concepts: weigh(profile(t)) };
}

// A wish ("Wants: an internship in Logistics") is not a skill: leave those lines out of the analysis.
const WISH = /^\W*(wants?|goals?|objective|career objective|muc tieu|mong muon|nguyen vong)\b/;
export function analyzeCV(raw) {
  const text = String(raw).split('\n').filter((l) => !WISH.test(norm(l))).join('\n');
  const fieldP = classify(NB, text);
  return { text, concepts: concepts(text), fieldP, maxP: Math.max(...Object.values(fieldP)), langs: cvLangs(text), ...experience(text) };
}

// Score one job (or JD) profile for one analysed CV: skills 40, field 25, experience 20, language 15.
export function score(cv, p, chosen) {
  let tot = 0, got = 0; const matched = [], missing = [];
  for (const [id, w] of [...p.concepts].sort((a, b) => b[1] - a[1])) { tot += w; if (cv.concepts.has(id)) { got += w; matched.push(id); } else missing.push(id); }
  const skills = tot ? 40 * got / (tot + 1.5) : 20; // +1.5: a post that names only 2 skills is weak evidence
  const fit = (cv.fieldP[p.field] ?? 0) / cv.maxP, field = 25 * (chosen ? 0.5 + 0.5 * fit : fit); // a field the student chose counts half
  const exp = p.need ? Math.max(cv.entries ? 4 : 0, 20 * Math.min(1, cv.months / p.need)) : 20 * Math.min(1, 0.4 + 0.2 * cv.entries); // ponytail: counts entries, not how relevant they are
  const langMissing = p.langs.filter((k) => !cv.langs[k]);
  const lang = p.langs.length ? 15 * p.langs.reduce((s, k) => s + (cv.langs[k]?.level || 0), 0) / p.langs.length : 15;
  const parts = { skills: Math.round(skills), field: Math.round(field), exp: Math.round(exp), lang: Math.round(lang) };
  return { total: parts.skills + parts.field + parts.exp + parts.lang, raw: skills + field + exp + lang, parts, matched, missing, langMissing };
}

const CITY = { 'ha noi': ['ha noi', 'ha dong'], hanoi: ['ha noi', 'ha dong'], hn: ['ha noi'], hcm: ['ho chi minh'], 'tp hcm': ['ho chi minh'], 'tphcm': ['ho chi minh'], 'sai gon': ['ho chi minh'], saigon: ['ho chi minh'], 'ho chi minh city': ['ho chi minh'], 'da nang': ['da nang'] };
export function matchJobs(cvText, { field, city } = {}) {
  const cv = analyzeCV(cvText);
  const c = norm(city).trim(), cities = c ? CITY[c] || [c] : null;
  const jobs = PROFILES.filter((p) => (!field || p.field === field) && (!cities || cities.some((x) => norm(p.job.location).includes(x))))
    .map((p) => ({ job: p.job, ...score(cv, p, !!field) }))
    .sort((a, b) => b.raw - a.raw || (a.job.contract_type === 'Thực tập' ? -1 : 1));
  return { cv, jobs };
}
export const getJob = (id) => JOBS.find((j) => j.job_id === String(id).trim().toUpperCase());

// ---------- raw CV text -> CV Markdown (no AI): headings, contact, "Role, Org (dates): task; task" lines ----------
const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/gi;
export const isVietnamese = (s) => (String(s).match(VI_CHARS) || []).length / Math.max(1, (String(s).match(/\p{L}/gu) || []).length) > 0.04;

const SEC = {
  summary: ['Summary', 'Tóm tắt', /^(summary|objective|career objective|profile|about me|about|wants?|goal|muc tieu( nghe nghiep)?|gioi thieu( ban than)?|tom tat)$/],
  education: ['Education', 'Học vấn', /^(education|academic background|hoc van|trinh do hoc van|qua trinh hoc tap)$/],
  experience: ['Experience', 'Kinh nghiệm', /^((work |professional |relevant )?experiences?|employment|work history|kinh nghiem( lam viec)?|qua trinh lam viec)$/],
  activities: ['Leadership & Activities', 'Hoạt động', /^(leadership( & activities| and activities)?|activities|extracurricular( activities)?|volunteer(ing| work)?|hoat dong( ngoai khoa| tinh nguyen)?)$/],
  projects: ['Projects', 'Dự án', /^(projects?|du an|academic projects?)$/],
  skills: ['Skills & Interests', 'Kỹ năng', /^((technical |hard |computer |it )?skills( & interests| and interests)?|ky nang( chuyen mon)?|tin hoc)$/],
  soft: ['Soft skills', 'Kỹ năng mềm', /^(soft skills?|ky nang mem)$/],
  languages: ['Languages', 'Ngoại ngữ', /^(languages?|ngoai ngu)$/],
  interests: ['Interests', 'Sở thích', /^(interests|hobbies|so thich)$/],
  certs: ['Certifications & Awards', 'Chứng chỉ & Giải thưởng', /^(certificat(e|es|ions)|chung chi|awards?( & certificates)?|giai thuong|thanh tich|honou?rs)$/],
};
const ORDER = ['summary', 'education', 'experience', 'activities', 'projects', 'skills', 'certs', 'other'];
const CLUB = /club|cau lac bo|clb|volunteer|tinh nguyen|union|doan|hoi sinh vien|society|student page|tiktok page|fanpage|team leader|president|treasurer|head of/;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s) => cap(s.trim().replace(/[.;,\s]+$/, ''));

export function parseRawCV(raw, lang = 'keep') {
  const text = String(raw).replace(/\r/g, '');
  if (/^##\s/m.test(text)) return text.trim(); // already CV Markdown
  const vi = lang === 'vi' || (lang === 'keep' && isVietnamese(text));
  const L = (k) => (k === 'other' ? (vi ? 'Khác' : 'Other') : SEC[k][vi ? 1 : 0]);
  const NOW = vi ? 'Hiện tại' : 'Present';
  const dates = (s) => s.replace(/\b(now|present|current|today)\b|(hiện tại|hiện nay|nay)$/gi, NOW).replace(/\s*(-|—|to|đến)\s*/g, ' – ').trim();
  const out = Object.fromEntries(ORDER.map((k) => [k, []])), lists = { tech: [], lang: [], soft: [], interests: [] };
  const contact = [];
  let name = '', sec = null, entry = null, lastBullet = null;

  const sectionOf = (label) => Object.keys(SEC).find((k) => SEC[k][2].test(norm(label).replace(/[:#*\-•\s]+$|^[#*\-•\s]+/g, '').trim()));
  const target = (k) => (k === 'soft' || k === 'languages' || k === 'interests' ? 'skills' : k);
  const newEntry = (k, head, sub, bullets = []) => { entry = { head, sub, bullets }; out[k].push(entry); lastBullet = null; return entry; };
  const listItems = (s) => s.split(/;\s*/).map((x) => x.trim().replace(/\.$/, '')).filter(Boolean);

  function item(line, k) {
    const bullet = /^[-*•●▪◦+]\s*/.test(line), t = line.replace(/^[-*•●▪◦+]\s*/, '').trim();
    if (!t) return;
    if (k === 'skills' || k === 'soft' || k === 'languages' || k === 'interests') {
      const lab = t.match(/^\*{0,2}([^:*]{2,30}):\*{0,2}\s*(.+)$/), key = lab ? sectionOf(lab[1]) : null;
      const kind = key === 'soft' || k === 'soft' ? 'soft' : key === 'languages' || k === 'languages' ? 'lang' : key === 'interests' || k === 'interests' ? 'interests' : null;
      for (const x of listItems(lab && key ? lab[2] : t)) (kind ? lists[kind] : Object.values(LANGS).some((L) => L.re.test(norm(x))) ? lists.lang : lists.tech).push(x);
      return;
    }
    if (k === 'summary') { out.summary.push({ text: clean(t) }); return; }
    // "Treasurer, Finance Club (09/2025 – now): keep the book; prepare a report"
    const m = t.match(/^([^:()]{3,90}?)\s*(?:\(([^)]*)\))?\s*:\s+(.+)$/);
    if (m && m[1].split(/\s+/).length <= 12) {
      const ro = m[1].split(/,\s*|\s+(?:at|tại)\s+/i), role = clean(ro[0]), org = clean(ro.slice(1).join(', ') || '');
      const where = k === 'experience' && CLUB.test(norm(m[1])) ? 'activities' : k;
      newEntry(where, [org || role, ''], [org ? role : '', m[2] ? dates(m[2]) : ''], m[3].split(/;\s+|\.\s+(?=\p{Lu})/u).map(clean).filter(Boolean));
      return;
    }
    const d = t.match(new RegExp(RANGE.source, 'i'));
    if (d && !bullet) {
      const rest = clean(t.replace(d[0], '').replace(/[()|,–-]+\s*$|^\s*[()|,–-]+/g, ''));
      if (entry && !entry.sub && !entry.bullets.length && out[k].includes(entry)) entry.sub = [rest, dates(d[0])];
      else newEntry(k, [rest, dates(d[0])], null);
      return;
    }
    if (!bullet && lastBullet && /^\p{Ll}/u.test(t)) { lastBullet.push(t); return; } // wrapped line
    if (!bullet && t.length <= 70 && k !== 'certs' && k !== 'other') {
      if (entry && out[k].includes(entry) && !entry.sub && !entry.bullets.length) entry.sub = [clean(t), ''];
      else newEntry(k, [clean(t), ''], null);
      return;
    }
    if (entry && out[k].includes(entry)) { entry.bullets.push(clean(t)); lastBullet = { push: (x) => { entry.bullets[entry.bullets.length - 1] += ' ' + x; } }; }
    else { out[k].push({ text: clean(t), bullet: true }); lastBullet = null; }
  }

  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  lines.forEach((line, i) => {
    const plain = line.replace(/^[#*\-•\s]+|[*\s]+$/g, '');
    if (/@|\+?\d[\d .]{8,}\d|linkedin\.com|github\.com|https?:\/\//i.test(line) && line.length < 160 && !sec) { contact.push(...line.split(/\s*[|·•]\s*/).filter(Boolean)); return; }
    if (i === 0 && plain.split(/\s+/).length <= 5 && !/\d|student|sinh vien|:/i.test(norm(plain)) && !sectionOf(plain)) { name = plain; return; }
    const head = sectionOf(plain);
    if (head && plain.length < 45) { sec = head; entry = null; lastBullet = null; return; }
    const lab = plain.match(/^([^:]{2,30}):\s*(.+)$/), labKey = lab && sectionOf(lab[1]);
    if (labKey) { sec = labKey; entry = null; item(lab[2], target(labKey) === 'skills' ? labKey : labKey); return; }
    // "Third-year student, Accounting & Auditing, Hanoi." -> Education
    if (!sec && /(?<![a-z])(student|sinh vien|undergraduate|graduate)(?![a-z])/.test(norm(line))) {
      const p = plain.replace(/\.$/, '').split(/,\s*/), major = p.find((x, j) => j > 0 && !/hanoi|ha noi|ho chi minh|hcm|da nang|viet nam|vietnam/i.test(norm(x)));
      const cityPart = p.slice(1).find((x) => /hanoi|ha noi|ho chi minh|hcm|da nang|sai gon/i.test(norm(x))) || '';
      newEntry('education', [vi ? '[Tên trường]' : '[University name]', cityPart], [major ? `${major} (${p[0].toLowerCase()})` : clean(p[0]), '[MM/YYYY] – [MM/YYYY]']);
      return;
    }
    item(line, target(sec || 'summary') === 'skills' ? sec : (sec ? target(sec) : 'summary'));
  });

  if (lists.tech.length) out.skills.push({ text: `**${vi ? 'Chuyên môn' : 'Technical'}:** ${lists.tech.join('; ')}` });
  if (lists.lang.length) out.skills.push({ text: `**${vi ? 'Ngoại ngữ' : 'Languages'}:** ${lists.lang.join('; ')}` });
  if (lists.soft.length) out.skills.push({ text: `**${vi ? 'Kỹ năng mềm' : 'Soft skills'}:** ${lists.soft.join('; ')}` });
  if (lists.interests.length) out.skills.push({ text: `**${vi ? 'Sở thích' : 'Interests'}:** ${lists.interests.join('; ')}` });
  if (!out.education.length) newEntry('education', [vi ? '[Tên trường]' : '[University name]', vi ? '[Thành phố]' : '[City]'], [vi ? '[Ngành học]' : '[Degree, major]', '[MM/YYYY] – [MM/YYYY]']);

  const cv = { name: name || (vi ? 'Họ và Tên' : 'Your Name'), header: [contact.length ? contact.join(' | ') : (vi ? 'email | số điện thoại | thành phố | linkedin.com/in/...' : 'email | phone | city | linkedin.com/in/...')],
    sections: ORDER.filter((k) => out[k].length).map((k) => ({ title: L(k), items: out[k] })) };
  return toMD(cv);
}

// ---------- tailor a CV Markdown to a JD (no AI): reorder by relevance + a Summary of true facts ----------
export function tailorOffline(md, jdText) {
  const jd = jdProfile(jdText), cvp = parseCV(md), vi = isVietnamese(md);
  const rel = (s) => [...concepts(s)].reduce((a, id) => a + (jd.concepts.get(id) || 0), 0);
  const itemText = (it) => it.head ? [...it.head, ...(it.sub || []), ...it.bullets].join(' ') : it.text;
  const changes = [];
  const stable = (arr, f) => arr.map((x, i) => [x, f(x), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map((x) => x[0]);

  const isSummary = (s) => /^(summary|tom tat|tóm tắt|objective|mục tiêu|profile)/i.test(s.title.trim());
  const rest = cvp.sections.filter((s) => !isSummary(s));
  for (const s of rest) {
    const before = s.items.map(itemText).join('\u0001');
    s.items = stable(s.items, (it) => rel(itemText(it)));
    for (const it of s.items) {
      if (it.bullets) it.bullets = stable(it.bullets, rel);
      if (it.text) { // "**Technical:** a; b; c" -> most relevant first
        const m = it.text.match(/^(\*\*[^*]+\*\*\s*)(.+)$/);
        if (m) { const sep = m[2].includes(';') ? '; ' : ', '; it.text = m[1] + stable(m[2].split(sep.trim()).map((x) => x.trim()), rel).join(sep); }
      }
    }
    if (s.items.map(itemText).join('\u0001') !== before) changes.push(vi ? `Đưa phần liên quan nhất lên đầu mục “${s.title}”` : `Put the most relevant items first in “${s.title}”`);
  }
  const edu = rest.findIndex((s) => /^(education|học vấn|hoc van)/i.test(s.title.trim()));
  const first = edu >= 0 ? [rest[edu]] : [], others = rest.filter((_, i) => i !== edu);
  const sorted = stable(others, (s) => (rel(s.items.map(itemText).join(' ')) > 0 ? rel(s.items.map(itemText).join(' ')) : 0));
  if (sorted.map((s) => s.title).join() !== others.map((s) => s.title).join()) changes.push(vi ? `Đổi thứ tự mục: ${sorted.map((s) => s.title).join(' → ')}` : `New section order: ${sorted.map((s) => s.title).join(' → ')}`);

  const cv = analyzeCV(md), sc = score(cv, jd);
  // Summary from facts already in the CV: major + the job's skills the CV shows + English level
  const major = cvp.sections.find((s) => s === first[0])?.items.find((it) => it.sub)?.sub[0].replace(/\s*\(.*\)$/, '').replace(/^\[.*\]$/, '') || '';
  const skills = sc.matched.filter((id) => !CONCEPT[id].soft && !(CONCEPT[id].implies || []).some(() => false)).slice(0, 5).map((id) => CONCEPT[id][vi ? 'vi' : 'en']);
  const enL = cv.langs.en?.label;
  const facts = [...skills, ...(jd.langs.includes('en') && enL ? [(vi ? 'tiếng Anh ' : 'English ') + `(${enL})`] : [])];
  const summary = facts.length ? { title: vi ? 'Tóm tắt' : 'Summary', items: [{ text: vi
    ? `${major ? `Sinh viên ${major}. ` : ''}Phù hợp với vị trí này: ${facts.join(', ')}.`
    : `${major ? `${major} student. ` : ''}Relevant to this job: ${facts.join(', ')}.` }] } : null;
  if (summary) changes.unshift(vi ? 'Thêm mục Tóm tắt ở đầu CV, chỉ dùng điều đã có trong CV' : 'Added a Summary at the top, using only facts already in your CV');
  cvp.sections = [...(summary ? [summary] : []), ...first, ...sorted];
  return { md: toMD(cvp), jd, ...sc, changes };
}

export const label = (id, lang) => (CONCEPT[id] || LANGS[id])?.[lang] || id;
export const action = (id, lang) => (CONCEPT[id]?.act || GEN)[lang];
export const fieldName = (f, lang) => (lang === 'vi' ? FIELD_VI[FIELDS.indexOf(f)] || f : f);
