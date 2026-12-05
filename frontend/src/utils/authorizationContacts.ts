const careManagerFields = [
  ["Name", "careManagerName"],
  ["Contact Type", "careManagerContactType"],
  ["Phone", "careManagerPhone"],
  ["Fax", "careManagerFax"],
  ["Notes", "careManagerNotes"],
] as const;

type CareManagerFields = Record<
  (typeof careManagerFields)[number][1],
  string
> & { legacyCareManagerDetails: string | null };

export function parseInsurancePhone(value: string) {
  const separator = " ext. ";
  const index = value.indexOf(separator);

  if (index >= 0 && index + separator.length < value.length) {
    return {
      phoneNumber: value.slice(0, index),
      phoneExtension: value.slice(index + separator.length),
    };
  }

  return { phoneNumber: value, phoneExtension: "" };
}

export function serializeCareManagerDetails(form: CareManagerFields): string {
  if (form.legacyCareManagerDetails !== null) {
    return form.legacyCareManagerDetails;
  }

  return careManagerFields
    .filter(([, field]) => form[field] !== "")
    .map(([label, field]) => `${label}: ${form[field]}`)
    .join("\n");
}

export function parseCareManagerDetails(details: string): CareManagerFields {
  const empty: CareManagerFields = {
    careManagerName: "",
    careManagerContactType: "",
    careManagerPhone: "",
    careManagerFax: "",
    careManagerNotes: "",
    legacyCareManagerDetails: null,
  };

  if (!details) return empty;

  const parsed = { ...empty };
  const legacy = {
    ...empty,
    legacyCareManagerDetails: details,
  };

  const lines = details.split("\n");
  let previousIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    const index = careManagerFields.findIndex(([label]) =>
      line.startsWith(`${label}: `)
    );

    if (index <= previousIndex) return legacy;

    const [label, field] = careManagerFields[index];
    const value = line.slice(label.length + 2);

    if (!value || value.includes("\r")) return legacy;

    if (field === "careManagerNotes") {
      parsed[field] = [value, ...lines.slice(i + 1)].join("\n");
      break;
    }

    parsed[field] = value;
    previousIndex = index;
  }

  return serializeCareManagerDetails(parsed) === details ? parsed : legacy;
}
