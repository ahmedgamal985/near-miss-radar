import type { HazardCategory, HazardObject, Site } from '../src/core/types';

/**
 * A labelled evaluation set: 100 near-miss reports from one construction site over 12 days,
 * written the way workers write them (short, informal, five languages, no zone name when the
 * QR poster already says where they are).
 *
 * `hazard` is the ground truth: reports with the same label describe the same real hazard and
 * belong in one risk story. `null` means "not a safety hazard". The hard cases are deliberate:
 * different hazards in the same place (Gate 4 scaffold vs. reversing trucks vs. a loose ladder),
 * the same equipment in different places (scaffolds at Gate 4 and on Floor 3, forklifts in the
 * warehouse and at the loading bay), and slip vs. fall hazards side by side on Floor 3.
 */
export const EVAL_SITE: Site = {
  id: 'eval',
  name: 'Evaluation site',
  timeZone: 'Asia/Dubai',
  zones: [
    { id: 'gate-4', name: 'Gate 4', aliases: ['بوابة 4', 'البوابة ٤', 'گیٹ 4', 'गेट 4'] },
    { id: 'crane', name: 'Crane area', aliases: ['tower crane', 'منطقة الونش', 'کرین ایریا', 'क्रेन एरिया'] },
    { id: 'floor-3', name: 'Floor 3', aliases: ['level 3', 'الدور الثالث', 'تیسری منزل', 'तीसरी मंजिल'] },
    { id: 'warehouse', name: 'Warehouse', aliases: ['store', 'المخزن', 'گودام', 'गोदाम'] },
    { id: 'loading-bay', name: 'Loading bay', aliases: ['dock', 'رصيف التحميل', 'لوڈنگ بے'] },
    { id: 'parking', name: 'Parking', aliases: ['car park', 'الجراج', 'پارکنگ'] },
  ],
  shifts: [
    { id: 'morning', name: 'Morning', startHour: 6 },
    { id: 'evening', name: 'Evening', startHour: 14 },
    { id: 'night', name: 'Night', startHour: 22 },
  ],
};

export interface EvalReport {
  /** Ground-truth hazard label; null = not a safety hazard. */
  hazard: string | null;
  /** Zone from the QR poster, or null when the worker used the general poster and wrote the place. */
  zone: string | null;
  lang: 'English' | 'Arabic' | 'Urdu' | 'Hindi' | 'Bengali';
  text: string;
  daysAgo: number;
  hour: number;
  device: string;
}

/** What a correct classification of each hazard looks like. */
export const TRUTH: Record<string, { category: HazardCategory; object: HazardObject; detail: string; severity: 1 | 2 | 3 | 4 | 5 }> = {
  'gate4-scaffold': { category: 'fall', object: 'scaffold', detail: 'unstable scaffold at gate 4', severity: 4 },
  'gate4-trucks': { category: 'vehicle', object: 'vehicle', detail: 'trucks reversing without banksman', severity: 4 },
  'gate4-ladder': { category: 'fall', object: 'ladder', detail: 'unsecured ladder at gate 4', severity: 3 },
  'crane-load': { category: 'struck_by', object: 'suspended_load', detail: 'load swinging over walkway', severity: 5 },
  'crane-trench': { category: 'collapse', object: 'trench', detail: 'unprotected trench near crane base', severity: 4 },
  'floor3-opening': { category: 'fall', object: 'floor_opening', detail: 'uncovered floor opening', severity: 5 },
  'floor3-oil': { category: 'slip_trip', object: 'floor_surface', detail: 'oil on floor near stairs', severity: 2 },
  'floor3-scaffold': { category: 'fall', object: 'scaffold', detail: 'scaffold missing guardrail on floor 3', severity: 4 },
  'floor3-exit': { category: 'fire_explosion', object: 'emergency_exit', detail: 'blocked emergency exit', severity: 3 },
  'wh-cable': { category: 'electrical', object: 'cable', detail: 'bare cable at warehouse panel', severity: 5 },
  'wh-gas': { category: 'fire_explosion', object: 'gas_cylinder', detail: 'gas cylinders stored near heat', severity: 4 },
  'wh-forklift': { category: 'vehicle', object: 'forklift', detail: 'forklift speeding in warehouse aisles', severity: 4 },
  'bay-forklift': { category: 'vehicle', object: 'forklift', detail: 'forklift reversing at loading bay', severity: 4 },
  'bay-edge': { category: 'fall', object: 'guardrail', detail: 'dock edge without barrier', severity: 3 },
  'parking-dark': { category: 'slip_trip', object: 'lighting', detail: 'no lighting in parking at night', severity: 2 },
  'parking-speed': { category: 'vehicle', object: 'vehicle', detail: 'cars speeding through parking', severity: 3 },
  's-extinguisher': { category: 'fire_explosion', object: 'fire_equipment', detail: 'missing fire extinguisher', severity: 3 },
  's-grinder': { category: 'caught_in', object: 'power_tool', detail: 'grinder without guard', severity: 3 },
  's-acid': { category: 'chemical', object: 'chemical_container', detail: 'leaking chemical drum', severity: 3 },
  's-harness': { category: 'fall', object: 'harness', detail: 'harness not clipped on', severity: 4 },
  's-hole-parking': { category: 'slip_trip', object: 'floor_opening', detail: 'pothole in parking', severity: 2 },
  's-crane-light': { category: 'struck_by', object: 'lighting', detail: 'crane area floodlight broken', severity: 2 },
  's-machine': { category: 'caught_in', object: 'machine', detail: 'mixer running with cover off', severity: 4 },
  's-stairs-gate': { category: 'slip_trip', object: 'stairs', detail: 'broken stair tread at gate 4 office', severity: 2 },
  's-wh-shelf': { category: 'struck_by', object: 'other', detail: 'overloaded shelf leaning', severity: 3 },
  's-bay-light': { category: 'slip_trip', object: 'lighting', detail: 'dock lights out', severity: 2 },
  's-floor3-drill': { category: 'electrical', object: 'power_tool', detail: 'drill with damaged lead', severity: 3 },
  's-crane-wind': { category: 'struck_by', object: 'crane', detail: 'crane operating in strong wind', severity: 4 },
  's-gas-bay': { category: 'fire_explosion', object: 'gas_cylinder', detail: 'gas cylinder unchained at dock', severity: 3 },
  's-exit-wh': { category: 'fire_explosion', object: 'emergency_exit', detail: 'warehouse exit sign off', severity: 2 },
};

const r = (hazard: string | null, zone: string | null, lang: EvalReport['lang'], text: string, daysAgo: number, hour: number, device: string): EvalReport => ({
  hazard,
  zone,
  lang,
  text,
  daysAgo,
  hour,
  device,
});

export const EVAL_REPORTS: EvalReport[] = [
  // Gate 4: the scaffold (8 reports, 5 languages, all shifts)
  r('gate4-scaffold', 'gate-4', 'Arabic', 'السقالة هنا بتتهز جامد لما حد بيطلع عليها', 9, 7, 'd01'),
  r('gate4-scaffold', 'gate-4', 'Urdu', 'سکیفولڈ ہل رہا ہے، ایک تختہ ڈھیلا ہے', 8, 23, 'd02'),
  r('gate4-scaffold', 'gate-4', 'English', 'Scaffold wobbles when two people are on it', 7, 10, 'd03'),
  r('gate4-scaffold', 'gate-4', 'Hindi', 'मचान का एक पट्टा टूटा हुआ है, पैर फिसल गया', 6, 16, 'd04'),
  r('gate4-scaffold', null, 'English', 'The scaffold at gate 4 still has that cracked plank', 5, 8, 'd05'),
  r('gate4-scaffold', 'gate-4', 'Arabic', 'لوح في السقالة مكسور وكنت هقع', 3, 22, 'd06'),
  r('gate4-scaffold', 'gate-4', 'Bengali', 'ভারা নড়ছে, উপরে উঠতে ভয় লাগে', 2, 9, 'd07'),
  r('gate4-scaffold', 'gate-4', 'English', 'scaffolding shaking again this morning', 0, 7, 'd03'),
  // Gate 4: trucks reversing (same place, different hazard)
  r('gate4-trucks', 'gate-4', 'English', 'Delivery truck reversed with no banksman, nearly hit a worker', 9, 11, 'd08'),
  r('gate4-trucks', 'gate-4', 'Arabic', 'الشاحنة رجعت لورا من غير حد يوجهها', 7, 13, 'd09'),
  r('gate4-trucks', 'gate-4', 'Urdu', 'ٹرک پیچھے آیا اور کوئی گائیڈ نہیں تھا', 5, 15, 'd10'),
  r('gate4-trucks', 'gate-4', 'Hindi', 'ट्रक बिना इशारे के पीछे आ गया', 3, 12, 'd11'),
  r('gate4-trucks', null, 'English', 'Trucks at gate 4 keep reversing blind into the walkway', 1, 14, 'd12'),
  // Gate 4: loose ladder (same place, related equipment)
  r('gate4-ladder', 'gate-4', 'English', 'Ladder by the site office is not tied off', 6, 9, 'd13'),
  r('gate4-ladder', 'gate-4', 'Urdu', 'سیڑھی بندھی ہوئی نہیں ہے، پھسل سکتی ہے', 4, 18, 'd14'),
  r('gate4-ladder', 'gate-4', 'Arabic', 'السلم مش متربط وبيتزحلق', 2, 10, 'd15'),
  // Crane area: load over the walkway
  r('crane-load', 'crane', 'English', 'Load swung over the walkway during the lift, nobody stopped people', 10, 9, 'd16'),
  r('crane-load', 'crane', 'Hindi', 'क्रेन का लोड लोगों के ऊपर से गुजर रहा था', 8, 15, 'd17'),
  r('crane-load', 'crane', 'Arabic', 'الحمولة عدت فوق الناس وهي متعلقة في الونش', 6, 10, 'd18'),
  r('crane-load', 'crane', 'Urdu', 'کرین کا لوڈ راستے کے اوپر سے گزرا', 4, 11, 'd19'),
  r('crane-load', 'crane', 'English', 'Again a sling load over the path, no exclusion zone', 2, 9, 'd20'),
  r('crane-load', null, 'English', 'Crane area: loads are lifted over people walking to the canteen', 0, 12, 'd21'),
  // Crane area: trench
  r('crane-trench', 'crane', 'English', 'Trench next to the crane base has no shoring or barrier', 7, 8, 'd22'),
  r('crane-trench', 'crane', 'Arabic', 'الخندق جنب قاعدة الونش مفتوح ومفيش حاجز', 5, 14, 'd23'),
  r('crane-trench', 'crane', 'Hindi', 'खाई के किनारे मिट्टी गिर रही है', 3, 9, 'd24'),
  // Floor 3: uncovered opening
  r('floor3-opening', 'floor-3', 'English', 'Floor opening by the lift shaft is uncovered', 11, 9, 'd25'),
  r('floor3-opening', 'floor-3', 'Arabic', 'فيه فتحة في الأرض من غير غطا', 9, 15, 'd26'),
  r('floor3-opening', 'floor-3', 'Urdu', 'فرش میں سوراخ کھلا ہے، کوئی گر سکتا ہے', 7, 23, 'd27'),
  r('floor3-opening', 'floor-3', 'Hindi', 'फर्श में बड़ा छेद खुला पड़ा है', 5, 10, 'd28'),
  r('floor3-opening', null, 'English', 'Level 3 the hole near the lift is still open', 3, 8, 'd29'),
  r('floor3-opening', 'floor-3', 'English', 'Someone moved the cover off the opening again', 1, 16, 'd30'),
  // Floor 3: oil near the stairs
  r('floor3-oil', 'floor-3', 'English', 'Oil on the floor near the stairs', 10, 11, 'd31'),
  r('floor3-oil', 'floor-3', 'Arabic', 'زيت على الأرضية جنب السلالم', 8, 9, 'd32'),
  r('floor3-oil', 'floor-3', 'Urdu', 'سیڑھیوں کے پاس تیل گرا ہوا ہے', 6, 14, 'd33'),
  r('floor3-oil', 'floor-3', 'Hindi', 'सीढ़ियों के पास तेल फैला है', 4, 20, 'd34'),
  r('floor3-oil', 'floor-3', 'English', 'slippery spill by the stairs, nearly slipped', 2, 7, 'd35'),
  // Floor 3: scaffold (same equipment as Gate 4, different place)
  r('floor3-scaffold', 'floor-3', 'English', 'Scaffold on the east side has no guardrail on top', 8, 10, 'd36'),
  r('floor3-scaffold', 'floor-3', 'Arabic', 'السقالة في الدور ده مفيهاش درابزين', 6, 11, 'd37'),
  r('floor3-scaffold', 'floor-3', 'Urdu', 'سکیفولڈ پر ریلنگ نہیں ہے', 3, 15, 'd38'),
  // Floor 3: blocked exit
  r('floor3-exit', 'floor-3', 'English', 'Emergency exit blocked by pallets', 9, 13, 'd39'),
  r('floor3-exit', 'floor-3', 'Arabic', 'مخرج الطوارئ مقفول بالخشب', 6, 10, 'd40'),
  r('floor3-exit', 'floor-3', 'Hindi', 'आपातकालीन निकास के आगे सामान रखा है', 2, 15, 'd41'),
  // Warehouse: bare cable at the panel
  r('wh-cable', 'warehouse', 'English', 'Bare cable hanging from the panel, sparks yesterday', 9, 8, 'd42'),
  r('wh-cable', 'warehouse', 'Arabic', 'سلك عريان طالع من لوحة الكهرباء', 8, 14, 'd43'),
  r('wh-cable', 'warehouse', 'Urdu', 'پینل سے ننگی تار لٹک رہی ہے', 6, 22, 'd44'),
  r('wh-cable', 'warehouse', 'Hindi', 'पैनल के पास नंगा तार है, चिंगारी निकली', 4, 9, 'd45'),
  r('wh-cable', null, 'English', 'Warehouse panel cable still exposed, someone will get a shock', 2, 11, 'd46'),
  r('wh-cable', 'warehouse', 'Bengali', 'প্যানেলের তার খোলা, শক লাগতে পারে', 1, 15, 'd47'),
  // Warehouse: gas cylinders
  r('wh-gas', 'warehouse', 'English', 'Gas cylinders stored next to the heater', 8, 9, 'd48'),
  r('wh-gas', 'warehouse', 'Arabic', 'اسطوانات الغاز جنب السخان', 5, 13, 'd49'),
  r('wh-gas', 'warehouse', 'Urdu', 'گیس سلنڈر ہیٹر کے پاس رکھے ہیں', 2, 10, 'd50'),
  // Warehouse: forklift speeding
  r('wh-forklift', 'warehouse', 'English', 'Forklift speeding down the aisles', 11, 10, 'd51'),
  r('wh-forklift', 'warehouse', 'Arabic', 'الرافعة الشوكية ماشية بسرعة بين الرفوف', 9, 15, 'd52'),
  r('wh-forklift', 'warehouse', 'Urdu', 'فورک لفٹ بہت تیز چل رہی ہے', 7, 9, 'd53'),
  r('wh-forklift', 'warehouse', 'Hindi', 'फोर्कलिफ्ट बहुत तेज चल रही थी, मैं बचा', 4, 16, 'd54'),
  r('wh-forklift', 'warehouse', 'English', 'forklift almost hit me at the corner', 1, 11, 'd55'),
  // Loading bay: forklift reversing (same equipment as the warehouse, different place)
  r('bay-forklift', 'loading-bay', 'English', 'Forklift reversing with no alarm at the dock', 8, 14, 'd56'),
  r('bay-forklift', 'loading-bay', 'Hindi', 'फोर्कलिफ्ट बिना हॉर्न के पीछे आई', 5, 8, 'd57'),
  r('bay-forklift', 'loading-bay', 'Arabic', 'الرافعة الشوكية رجعت من غير صفارة', 2, 13, 'd58'),
  // Loading bay: dock edge
  r('bay-edge', 'loading-bay', 'English', 'No barrier at the dock edge, 1.5 m drop', 7, 10, 'd59'),
  r('bay-edge', 'loading-bay', 'Urdu', 'کنارے پر کوئی ریلنگ نہیں ہے', 4, 12, 'd60'),
  r('bay-edge', 'loading-bay', 'Arabic', 'حافة الرصيف مفيهاش درابزين', 1, 9, 'd61'),
  // Parking: no lighting
  r('parking-dark', 'parking', 'English', 'Parking is completely dark at night', 9, 23, 'd62'),
  r('parking-dark', 'parking', 'Arabic', 'الجراج ضلمة خالص بالليل', 6, 22, 'd63'),
  r('parking-dark', 'parking', 'Urdu', 'رات کو پارکنگ میں لائٹ نہیں ہے', 3, 23, 'd64'),
  // Parking: speeding cars
  r('parking-speed', 'parking', 'English', 'Cars drive too fast through the car park', 8, 7, 'd65'),
  r('parking-speed', 'parking', 'Hindi', 'गाड़ी बहुत तेज चलती है पार्किंग में', 5, 18, 'd66'),
  r('parking-speed', 'parking', 'Arabic', 'العربيات بتجري بسرعة في الجراج', 3, 7, 'd67'),
  r('parking-speed', 'parking', 'English', 'A car nearly hit two workers walking to the gate', 1, 17, 'd68'),
  // One-off hazards (each its own risk)
  r('s-extinguisher', 'warehouse', 'English', 'Fire extinguisher missing from its bracket', 6, 9, 'd69'),
  r('s-grinder', 'loading-bay', 'English', 'Grinder used with the guard removed', 5, 10, 'd70'),
  r('s-acid', 'warehouse', 'Arabic', 'برميل كيماوي بيسرب على الأرض', 4, 11, 'd71'),
  r('s-harness', 'floor-3', 'Urdu', 'ایک بندہ بغیر ہارنس کلپ کیے کنارے پر کام کر رہا تھا', 7, 10, 'd72'),
  r('s-hole-parking', 'parking', 'English', 'Big pothole at the parking entrance', 10, 8, 'd73'),
  r('s-crane-light', 'crane', 'English', 'Floodlight at the crane area is broken', 9, 22, 'd74'),
  r('s-machine', 'loading-bay', 'Hindi', 'मिक्सर मशीन का कवर खुला है और वो चल रही है', 3, 9, 'd75'),
  r('s-stairs-gate', 'gate-4', 'English', 'Stair tread to the site office is broken', 11, 12, 'd76'),
  r('s-wh-shelf', 'warehouse', 'English', 'Top shelf is overloaded and leaning', 6, 15, 'd77'),
  r('s-bay-light', 'loading-bay', 'Arabic', 'نور الرصيف مطفي بالليل', 8, 23, 'd78'),
  r('s-floor3-drill', 'floor-3', 'English', 'Drill with a cut lead being used', 2, 13, 'd79'),
  r('s-crane-wind', 'crane', 'English', 'Crane kept lifting in strong wind', 5, 16, 'd80'),
  r('s-gas-bay', 'loading-bay', 'Urdu', 'گیس سلنڈر زنجیر کے بغیر کھڑا ہے', 6, 11, 'd81'),
  r('s-exit-wh', 'warehouse', 'English', 'Exit sign in the warehouse is not lit', 3, 21, 'd82'),
  // Not safety hazards
  r(null, 'parking', 'English', 'Canteen is too crowded at lunch', 4, 12, 'd83'),
  r(null, 'gate-4', 'Arabic', 'الواي فاي في الكرفانة ضعيف', 6, 19, 'd84'),
  r(null, 'warehouse', 'English', 'Thanks for fixing the lights last week', 2, 10, 'd85'),
  r(null, 'floor-3', 'Urdu', 'تنخواہ ابھی تک نہیں آئی', 5, 20, 'd86'),
  r(null, 'crane', 'English', 'test', 7, 9, 'd87'),
  r(null, 'loading-bay', 'Hindi', 'बस आज फिर देर से आई', 3, 6, 'd88'),
  r(null, 'parking', 'English', 'Can we get more chairs in the rest area?', 1, 13, 'd89'),
  r(null, 'gate-4', 'English', 'Who do I ask about my ID badge?', 8, 9, 'd90'),
  r(null, 'warehouse', 'Arabic', 'الأكل النهارده كان بارد', 2, 13, 'd91'),
  r(null, 'floor-3', 'English', 'Good job on the new signs everyone', 0, 9, 'd92'),
  r(null, 'crane', 'Urdu', 'چھٹی کی درخواست کہاں دوں؟', 4, 18, 'd93'),
  // More reports of known hazards, from people who already reported (same phone)
  r('floor3-oil', 'floor-3', 'English', 'Oil is still there by the stairs', 1, 8, 'd31'),
  r('wh-cable', 'warehouse', 'English', 'Cable at the panel still not fixed', 0, 9, 'd42'),
  r('crane-load', 'crane', 'English', 'Load over the walkway again today', 0, 10, 'd16'),
  r('gate4-trucks', 'gate-4', 'English', 'Truck reversing again with no one guiding it', 0, 11, 'd08'),
  r('parking-dark', 'parking', 'Bengali', 'রাতে পার্কিংয়ে কোনো আলো নেই', 0, 23, 'd95'),
  r('bay-edge', 'loading-bay', 'English', 'Dock edge still has no barrier', 0, 14, 'd59'),
];
