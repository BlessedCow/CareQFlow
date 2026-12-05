import { useLayoutEffect, useState } from "react";
import { fetchNoteReminders } from "../api/notes";
import { useNotesResource } from "../hooks/useNotesResource";
import { NoteReminderDialog } from "./notes/NoteReminderDialog";
import { Button } from "../components/ui/Button";

import { Notice } from "../components/ui/Notice";
import { CalendarPage } from "../components/CalendarPage";
import Filters, {
  type LocFilter,
  type WorkQueueFilter,
} from "../components/Filters";
import type { AuthRequest } from "../types/auth";

import type { DateRange } from "../utils/dateRanges";

interface CalendarRoutePageProps {
  darkMode: boolean;
  isLoadingAuths: boolean;
  authsError: string | null;
  selectedFacility: string;
  setSelectedFacility: (value: string) => void;
  facilities: string[];
  selectedInsurance: string;
  setSelectedInsurance: (value: string) => void;
  insurances: string[];
  selectedLoc: LocFilter;
  setSelectedLoc: (value: LocFilter) => void;
  selectedWorkQueue: WorkQueueFilter;
  setSelectedWorkQueue: (value: WorkQueueFilter) => void;
  filteredData: AuthRequest[];
  onSelectAuth: (auth: AuthRequest) => void;
  notesEnabled?: boolean;
}

export function CalendarRoutePage({
  darkMode,
  isLoadingAuths,
  authsError,
  selectedFacility,
  setSelectedFacility,
  facilities,
  selectedInsurance,
  setSelectedInsurance,
  insurances,
  selectedLoc,
  setSelectedLoc,
  selectedWorkQueue,
  setSelectedWorkQueue,
  filteredData,
  onSelectAuth,
  notesEnabled = false,
}: CalendarRoutePageProps) {
  const [dateRange, setDateRange] = useState<DateRange>("all");
  const reminders = useNotesResource(fetchNoteReminders, notesEnabled);
  const [selectedNoteId, setSelectedNoteId] = useState<number | null>(null);
  useLayoutEffect(() => { if (!notesEnabled) setSelectedNoteId(null); }, [notesEnabled]);
  return (
    <>
      {isLoadingAuths && <Notice>Loading authorization records...</Notice>}
      {authsError && <Notice tone="danger">{authsError}</Notice>}

      <Filters
        dateRange={dateRange}
        setDateRange={setDateRange}
        selectedFacility={selectedFacility}
        setSelectedFacility={setSelectedFacility}
        facilities={facilities}
        selectedInsurance={selectedInsurance}
        setSelectedInsurance={setSelectedInsurance}
        insurances={insurances}
        selectedLoc={selectedLoc}
        setSelectedLoc={setSelectedLoc}
        selectedWorkQueue={selectedWorkQueue}
        setSelectedWorkQueue={setSelectedWorkQueue}
        darkMode={darkMode}
        defaultDateRange="all"
        dateLabel="Calendar event dates"
        onClearFilters={() => {
          setDateRange("all");
          setSelectedFacility("All");
          setSelectedInsurance("All");
          setSelectedLoc("All");
          setSelectedWorkQueue("All");
        }}
      />

      {notesEnabled && reminders.value && <div className="flex justify-end"><Button onClick={reminders.reload}>Refresh reminders</Button></div>}
      {reminders.loading && <Notice>Loading personal reminders...</Notice>}
      {reminders.error && <div className="flex flex-wrap items-center gap-2"><Notice tone="warning">Personal reminders could not be loaded. Authorization events remain available.</Notice><Button onClick={reminders.reload}>Retry reminders</Button></div>}
      <CalendarPage
        data={filteredData}
        eventDateRange={dateRange}
        darkMode={darkMode}
        onSelectAuth={onSelectAuth}
        reminders={reminders.value ?? undefined}
        onSelectNote={notesEnabled ? setSelectedNoteId : undefined}
      />
      {notesEnabled && selectedNoteId !== null && <NoteReminderDialog key={selectedNoteId} noteId={selectedNoteId} onClose={() => setSelectedNoteId(null)} />}
    </>
  );
}
