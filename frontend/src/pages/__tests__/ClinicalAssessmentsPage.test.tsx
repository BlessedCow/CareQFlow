import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchClinicalAssessments, type ClinicalAssessmentRecord } from "../../api/clinicalAssessments";
import type { ClinicalAssessmentInstrument } from "../../api/clinicalAssessmentCatalog";
import { AssessmentTrends, buildSeries } from "../../components/authorizations/AssessmentTrends";
import ClinicalAssessmentsPage from "../ClinicalAssessmentsPage";

vi.mock("../../api/clinicalAssessments", async (original) => ({
  ...(await original<typeof import("../../api/clinicalAssessments")>()),
  fetchClinicalAssessments: vi.fn(),
}));
vi.mock("../../api/clinicalAssessmentCatalog", () => ({
  fetchClinicalAssessmentCatalog: async () => [definition],
}));
vi.mock("../../api/assessmentDocuments", async (original) => ({
  ...(await original<typeof import("../../api/assessmentDocuments")>()),
  fetchAssessmentDocuments: async () => [],
}));

const definition: ClinicalAssessmentInstrument = {
  instrument: "PHQ-9", category: "Screening", aliases: ["PHQ9"],
  min_score: 0, max_score: 27, whole_number: true, score_bands: [],
  result_formats: [], version_required: false, version_options: [],
};
const record: ClinicalAssessmentRecord = {
  id: 4, auth_id: 1, auth_event_id: 10, instrument: "PHQ9", score: 0,
  assessed_at: "2025-01-10", loc: null, source: "imported",
  created_at: "2025-01-11", updated_at: "2025-01-12",
};
const data = ["North", "South", "East"].map((facility, index) => ({
  id: String(index + 1), facility, patientId: "Example", admissionDate: "2025-01-01",
  authNumber: "Ref" + index, isVoided: index === 2,
}));

beforeEach(() => vi.mocked(fetchClinicalAssessments).mockReset());

function select(id: string) {
  fireEvent.click(screen.getByRole("button", { name: `View assessments for authorization #${id}` }));
}

it("keeps duplicate dates and zero scores, filters history and shows provenance without edits", async () => {
  vi.mocked(fetchClinicalAssessments).mockResolvedValue([
    record, { ...record, id: 5, instrument: "PHQ-9", score: 7 },
    { ...record, id: 6, assessed_at: "2025-01-09", score: 3 },
    { ...record, id: 7, instrument: "Other", score: null },
  ]);
  render(<ClinicalAssessmentsPage data={data} loading={false} error={null} />);
  expect(screen.queryByText(/East/)).toBeNull();
  expect(fetchClinicalAssessments).not.toHaveBeenCalled();
  select("1");
  const trends = within(await screen.findByRole("region", { name: "Score trends" }));
  expect(trends.getAllByRole("figure")).toHaveLength(1);
  expect(trends.getAllByRole("listitem")).toHaveLength(3);
  expect(trends.getByText("0")).toBeVisible();
  expect(screen.queryByText("Add Assessment")).toBeNull();
  expect(screen.getAllByText(/Source: imported/)).toHaveLength(4);
  fireEvent.change(screen.getByLabelText("Assessed from"), { target: { value: "2025-01-10" } });
  fireEvent.change(screen.getByLabelText("Assessed through"), { target: { value: "2025-01-10" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Instrument" }), { target: { value: "PHQ-9" } });
  expect(trends.getAllByRole("listitem")).toHaveLength(2);
  expect(within(screen.getByRole("table", { name: "Recorded clinical assessments" })).getAllByRole("row")).toHaveLength(3);
  fireEvent.click(screen.getByText("Reset filters"));
  expect(trends.getAllByRole("listitem")).toHaveLength(3);
  fireEvent.change(screen.getByRole("combobox", { name: "Facility" }), { target: { value: "South" } });
  expect(screen.queryByRole("table", { name: "Recorded clinical assessments" })).toBeNull();
  const options = within(screen.getByRole("table", { name: "Authorizations" }));
  expect(options.queryByText(/North/)).toBeNull();
  expect(options.getByText(/South/)).toBeInTheDocument();
});

it("aborts stale requests and ignores late results for a different authorization", async () => {
  let resolve!: (rows: ClinicalAssessmentRecord[]) => void;
  vi.mocked(fetchClinicalAssessments)
    .mockReturnValueOnce(new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce([]);
  render(<ClinicalAssessmentsPage data={data} loading={false} error={null} />);
  select("1");
  select("2");
  expect(vi.mocked(fetchClinicalAssessments).mock.calls[0][1]?.aborted).toBe(true);
  await screen.findByText(/No clinical assessments recorded/);
  await act(async () => resolve([record]));
  expect(screen.queryByRole("table", { name: "Recorded clinical assessments" })).toBeNull();
});

it("separates numeric components by method and version and skips missing values", () => {
  const catalog = [{
    ...definition, instrument: "Example", version_required: true, version_options: ["A", "B"],
    result_formats: ["raw", "scaled"].map((method) => ({
      scoring_method: method, label: method,
      components: [{
        component_key: "part", label: "Part", min_score: 0, max_score: 10,
        whole_number: true, score_step: null, score_bands: [], coded_values: [], required: true,
      }],
    })),
  }];
  const base = {
    ...record, instrument: "Example", instrument_version: "A", scoring_method: "raw", score: null,
    results: [{ component_key: "part", numeric_value: 2, coded_value: null }],
  };
  const series = buildSeries([
    base, { ...base, id: 5, scoring_method: "scaled" }, { ...base, id: 6, instrument_version: "B" },
    { ...base, id: 7, results: [] },
  ], catalog);
  expect(series.map((item) => item.points.length)).toEqual([1, 1, 1]);
});

it("filters by admission dates and reference, and retains score filters between authorizations", async () => {
  vi.mocked(fetchClinicalAssessments).mockResolvedValue([record]);
  const entries = [
    { ...data[0], patientId: "Zeta", admissionDate: "2024-01-01" },
    { ...data[1], patientId: "Alpha", admissionDate: "2025-01-01" },
    data[2],
  ];
  render(<ClinicalAssessmentsPage data={entries} loading={false} error={null} />);
  const selector = screen.getByRole("table", { name: "Authorizations" });
  expect(within(selector).getAllByRole("row")[1]).toHaveTextContent("Alpha");
  fireEvent.change(screen.getByRole("combobox", { name: "Sort authorizations" }), { target: { value: "admission-oldest" } });
  expect(within(selector).getAllByRole("row")[1]).toHaveTextContent("Zeta");
  fireEvent.change(screen.getByLabelText("Search authorizations"), { target: { value: "Ref1" } });
  expect(within(selector).getAllByRole("row")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Reset authorization filters" }));
  fireEvent.change(screen.getByLabelText("Admitted from"), { target: { value: "2025-01-01" } });
  expect(within(selector).getAllByRole("row")).toHaveLength(2);
  select("2");
  await screen.findByRole("region", { name: "Score trends" });
  fireEvent.change(screen.getByLabelText("Assessed from"), { target: { value: "2025-01-09" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Instrument" }), { target: { value: "PHQ-9" } });
  fireEvent.click(screen.getByRole("button", { name: "Reset authorization filters" }));
  select("1");
  await screen.findByRole("region", { name: "Score trends" });
  expect(screen.getByLabelText("Assessed from")).toHaveValue("2025-01-09");
  expect(screen.getByRole("combobox", { name: "Instrument" })).toHaveValue("PHQ-9");
});

it("collapses component charts under the instrument total", () => {
  const withdrawal = { ...definition, instrument: "CIWA-Ar", max_score: 67, aliases: [],
    optional_components: ["tremor", "sweating"].map(component_key => ({ component_key, label: component_key,
      min_score: 0, max_score: 7, whole_number: true, score_step: null, score_bands: [], coded_values: [], required: false })),
  };
  const row = { ...record, instrument: "CIWA-Ar", score: 42,
    results: [{ component_key: "tremor", numeric_value: 5, coded_value: null }] };
  render(<AssessmentTrends records={[row]} visible={[row]} catalog={[withdrawal]}
    filters={{ instrument: "", from: "", through: "" }} onChange={vi.fn()} />);
  const summary = screen.getByLabelText("Show CIWA-Ar component trends");
  expect(summary.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("42")).toBeVisible();
  expect(screen.getByText("5")).not.toBeVisible();
  fireEvent.click(summary);
  expect(screen.getByText("5")).toBeVisible();
});
