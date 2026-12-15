import type { ParamValues, TemplateSchema } from "@/lib/cad/types";

/**
 * MẪU E312 — RẬP ĐỒ BỘ THUN NỮ DÁNG VỪA (Women's Knit Loungewear / Pajama Set)
 * Áo cổ chữ V phối viền dây nơ tay dài + Quần suông cạp chun lưng (Chồm sau +4 cm chuẩn)
 */
export type KnitNeckStyle = "v-neck" | "crew-neck";

export interface KnitLoungeSetParams {
  // Top (Áo bộ thun tay dài — Cổ tim V hoặc Cổ tròn)
  neckStyle: KnitNeckStyle;
  chest: number; // Vòng ngực áo thành phẩm (cm)
  shoulder: number; // Rộng vai (cm)
  armhole: number; // Tổng vòng nách (Front + Back Armhole Perimeter, cm)
  topLength: number; // Dài áo từ đỉnh vai HSP (cm)
  sleeveLength: number; // Dài tay áo (cm)
  cuffOpening: number; // Vòng cửa tay (cm)
  vNeckDrop: number; // Hạ cổ tim trước (cm)
  crewNeckDrop: number; // Hạ cổ tròn trước (cm)
  // Pants (Quần suông cạp chun)
  waist: number; // Vòng lưng quần kéo giãn vừa (cm)
  hip: number; // Vòng mông quần thành phẩm (cm)
  thigh: number; // Vòng đùi quần (cm)
  hemOpening: number; // Vòng ống lai quần suông (cm)
  pantLength: number; // Dài quần ngoài (Outseam, cm)
  crotchDepth: number; // Hạ đáy trước (cm)
  waistbandHeight: number; // Bản cạp chun (cm)
  // Allowances & Options
  seamAllowance: number; // Đường may vắt sổ 4 chỉ (0.8 cm chuẩn hàng thun)
  hemAllowance: number; // Gập lai áo/tay/quần (2.0 cm)
  includeSidePockets: boolean;
}

export const E312_PRESETS = {
  sizeM: {
    label: "E312 Size M (Chuẩn)",
    sublabel: "Ngực 96 • Mông 100 • Dài quần 95",
    values: {
      chest: 96,
      shoulder: 39,
      armhole: 44,
      topLength: 62,
      sleeveLength: 56,
      cuffOpening: 22,
      vNeckDrop: 16.5,
      crewNeckDrop: 9.5,
      waist: 76,
      hip: 100,
      thigh: 60,
      hemOpening: 46,
      pantLength: 95,
      crotchDepth: 27,
      waistbandHeight: 3.5,
    },
  },
  sizeS: {
    label: "E312 Size S (Nhỏ)",
    sublabel: "Ngực 92 • Mông 96 • Dài quần 93",
    values: {
      chest: 92,
      shoulder: 37.5,
      armhole: 42,
      topLength: 60,
      sleeveLength: 54.5,
      cuffOpening: 21,
      vNeckDrop: 16,
      crewNeckDrop: 9,
      waist: 72,
      hip: 96,
      thigh: 57.5,
      hemOpening: 44,
      pantLength: 93,
      crotchDepth: 26,
      waistbandHeight: 3.5,
    },
  },
  sizeL: {
    label: "E312 Size L (Rộng vừa)",
    sublabel: "Ngực 100 • Mông 104 • Dài quần 97",
    values: {
      chest: 100,
      shoulder: 40.5,
      armhole: 46,
      topLength: 64,
      sleeveLength: 57.5,
      cuffOpening: 23,
      vNeckDrop: 17,
      crewNeckDrop: 10,
      waist: 80,
      hip: 104,
      thigh: 62.5,
      hemOpening: 48,
      pantLength: 97,
      crotchDepth: 28,
      waistbandHeight: 3.5,
    },
  },
  sizeXL: {
    label: "E312 Size XL (Bigsize)",
    sublabel: "Ngực 106 • Mông 110 • Dài quần 99",
    values: {
      chest: 106,
      shoulder: 42,
      armhole: 48.5,
      topLength: 66,
      sleeveLength: 58.5,
      cuffOpening: 24,
      vNeckDrop: 17.5,
      crewNeckDrop: 10.5,
      waist: 86,
      hip: 110,
      thigh: 66,
      hemOpening: 50,
      pantLength: 99,
      crotchDepth: 29.5,
      waistbandHeight: 3.8,
    },
  },
} as const;

export const knitLoungeSetSchema: TemplateSchema = {
  groups: [
    {
      id: "top-specs",
      title: "Thông số Áo bộ tay dài (E312 Top)",
      description: "Hỗ trợ chọn Cổ chữ V hoặc Cổ tròn • Dáng vừa Cotton thun / Borip",
    },
    {
      id: "pant-specs",
      title: "Thông số Quần suông cạp chun (E312 Pants — Chồm sau +4 cm)",
      description: "Thân sau chồm thân trước chuẩn +4.0 cm trên Eo, Mông, Đùi, Gối, Lai",
    },
    {
      id: "construction",
      title: "Đường may hàng thun & Chi tiết phụ",
      description: "Vắt sổ 4 chỉ 0.8 cm, gập lai trần đè 2.0 cm & túi sườn",
    },
  ],
  fields: [
    {
      key: "neckStyle",
      type: "select",
      group: "top-specs",
      label: "Kiểu cổ áo (Neckline Style)",
      shortLabel: "Kiểu cổ",
      defaultValue: "v-neck",
      options: [
        { value: "v-neck", label: "Cổ chữ V phối dây nơ (V-Neck)" },
        { value: "crew-neck", label: "Cổ tròn bo cổ thun (Round / Crew Neck)" },
      ],
    },
    {
      key: "chest",
      type: "number",
      group: "top-specs",
      label: "Vòng ngực áo thành phẩm (Chest)",
      shortLabel: "Vòng ngực",
      defaultValue: 96,
      min: 80,
      max: 132,
      step: 1,
      unit: "cm",
    },
    {
      key: "shoulder",
      type: "number",
      group: "top-specs",
      label: "Rộng vai áo (Shoulder Width)",
      shortLabel: "Rộng vai",
      defaultValue: 39,
      min: 33,
      max: 52,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "armhole",
      type: "number",
      group: "top-specs",
      label: "Vòng nách áo (Armhole Perimeter)",
      shortLabel: "Vòng nách",
      description: "Tổng vòng nách thân trước + thân sau (tự động khớp đầu tay dài)",
      defaultValue: 44,
      min: 34,
      max: 58,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "topLength",
      type: "number",
      group: "top-specs",
      label: "Dài áo từ đỉnh vai (Top Length HSP)",
      shortLabel: "Dài áo",
      defaultValue: 62,
      min: 48,
      max: 78,
      step: 1,
      unit: "cm",
    },
    {
      key: "sleeveLength",
      type: "number",
      group: "top-specs",
      label: "Dài tay áo (Long Sleeve Length)",
      shortLabel: "Dài tay",
      defaultValue: 56,
      min: 20,
      max: 68,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "cuffOpening",
      type: "number",
      group: "top-specs",
      label: "Vòng cửa tay (Sleeve Opening)",
      shortLabel: "Cửa tay",
      defaultValue: 22,
      min: 16,
      max: 36,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "vNeckDrop",
      type: "number",
      group: "top-specs",
      label: "Sâu cổ chữ V phối dây nơ (V-Neck Drop)",
      shortLabel: "Sâu cổ V",
      defaultValue: 16.5,
      min: 10,
      max: 24,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "crewNeckDrop",
      type: "number",
      group: "top-specs",
      label: "Sâu cổ tròn trước (Crew Neck Drop)",
      shortLabel: "Sâu cổ tròn",
      description: "Áp dụng khi chọn Kiểu cổ = Cổ tròn (Round / Crew Neck)",
      defaultValue: 9.5,
      min: 6.5,
      max: 15,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "waist",
      type: "number",
      group: "pant-specs",
      label: "Vòng lưng cạp chun (Elastic Waist)",
      shortLabel: "Lưng quần",
      defaultValue: 76,
      min: 60,
      max: 120,
      step: 1,
      unit: "cm",
    },
    {
      key: "hip",
      type: "number",
      group: "pant-specs",
      label: "Vòng mông quần thành phẩm (Hip)",
      shortLabel: "Vòng mông",
      defaultValue: 100,
      min: 82,
      max: 140,
      step: 1,
      unit: "cm",
    },
    {
      key: "thigh",
      type: "number",
      group: "pant-specs",
      label: "Vòng đùi quần (Thigh)",
      shortLabel: "Vòng đùi",
      defaultValue: 60,
      min: 46,
      max: 84,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "hemOpening",
      type: "number",
      group: "pant-specs",
      label: "Vòng ống lai quần suông (Leg Opening)",
      shortLabel: "Ống quần",
      defaultValue: 46,
      min: 28,
      max: 68,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "pantLength",
      type: "number",
      group: "pant-specs",
      label: "Dài quần ngoài (Outseam Length)",
      shortLabel: "Dài quần",
      defaultValue: 95,
      min: 60,
      max: 112,
      step: 1,
      unit: "cm",
    },
    {
      key: "crotchDepth",
      type: "number",
      group: "pant-specs",
      label: "Hạ đáy quần trước (Front Rise)",
      shortLabel: "Hạ đáy",
      defaultValue: 27,
      min: 20,
      max: 38,
      step: 0.5,
      unit: "cm",
    },
    {
      key: "waistbandHeight",
      type: "number",
      group: "pant-specs",
      label: "Bản rộng cạp chun (Elastic Band)",
      shortLabel: "Bản chun",
      defaultValue: 3.5,
      min: 2.5,
      max: 5.5,
      step: 0.2,
      unit: "cm",
    },
    {
      key: "seamAllowance",
      type: "number",
      group: "construction",
      label: "Đường may vắt sổ 4 chỉ (Overlock SA)",
      shortLabel: "Đường may",
      defaultValue: 0.8,
      min: 0.5,
      max: 1.5,
      step: 0.1,
      unit: "cm",
    },
    {
      key: "hemAllowance",
      type: "number",
      group: "construction",
      label: "Gập lai trần đè (Coverstitch Hem)",
      shortLabel: "Gập lai",
      defaultValue: 2.0,
      min: 1.2,
      max: 3.5,
      step: 0.2,
      unit: "cm",
    },
    {
      key: "includeSidePockets",
      type: "toggle",
      group: "construction",
      label: "Kèm túi sườn quần (In-Seam Side Pocket ×4)",
      shortLabel: "Túi sườn",
      description: "Bật để thêm mảnh lót túi sườn (Nhóm L — Vải lót / túi mềm)",
      defaultValue: true,
      activeLabel: "8 mảnh rập",
      inactiveLabel: "7 mảnh rập",
    },
  ],
};

export function parseKnitLoungeSetParams(raw: ParamValues): KnitLoungeSetParams {
  return {
    neckStyle: raw.neckStyle === "crew-neck" ? "crew-neck" : "v-neck",
    chest: Math.min(132, Math.max(80, Number(raw.chest ?? 96))),
    shoulder: Math.min(52, Math.max(33, Number(raw.shoulder ?? 39))),
    armhole: Math.min(58, Math.max(34, Number(raw.armhole ?? 44))),
    topLength: Math.min(78, Math.max(48, Number(raw.topLength ?? 62))),
    sleeveLength: Math.min(68, Math.max(20, Number(raw.sleeveLength ?? 56))),
    cuffOpening: Math.min(36, Math.max(16, Number(raw.cuffOpening ?? 22))),
    vNeckDrop: Math.min(24, Math.max(10, Number(raw.vNeckDrop ?? 16.5))),
    crewNeckDrop: Math.min(15, Math.max(6.5, Number(raw.crewNeckDrop ?? 9.5))),
    waist: Math.min(120, Math.max(60, Number(raw.waist ?? 76))),
    hip: Math.min(140, Math.max(82, Number(raw.hip ?? 100))),
    thigh: Math.min(84, Math.max(46, Number(raw.thigh ?? 60))),
    hemOpening: Math.min(68, Math.max(28, Number(raw.hemOpening ?? 46))),
    pantLength: Math.min(112, Math.max(60, Number(raw.pantLength ?? 95))),
    crotchDepth: Math.min(38, Math.max(20, Number(raw.crotchDepth ?? 27))),
    waistbandHeight: Math.min(5.5, Math.max(2.5, Number(raw.waistbandHeight ?? 3.5))),
    seamAllowance: Math.min(1.5, Math.max(0.5, Number(raw.seamAllowance ?? 0.8))),
    hemAllowance: Math.min(3.5, Math.max(1.2, Number(raw.hemAllowance ?? 2.0))),
    includeSidePockets:
      raw.includeSidePockets === undefined ? true : Boolean(raw.includeSidePockets),
  };
}

export function getKnitLoungeSetDefaults(): ParamValues {
  const out: ParamValues = {};
  for (const f of knitLoungeSetSchema.fields) {
    out[f.key] = f.defaultValue;
  }
  return out;
}
