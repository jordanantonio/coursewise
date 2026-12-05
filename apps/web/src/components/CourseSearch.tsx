import { type Course, checkCourse, type Plan, searchCourses, summarize } from "@coursewise/core";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { calendarLabel, courseFacts, courseSlug } from "../lib/course-format.ts";
import { usePlan } from "../lib/plan.ts";
import styles from "./CourseSearch.module.css";
import { PlanToggle } from "./PlanToggle.tsx";
import { CourseStatus, RequirementLines, uncheckedLines } from "./RequirementLines.tsx";
import { RoadmapModal } from "./RoadmapModal.tsx";

const filters = ["All", "Fall", "Winter", "No prerequisites"] as const;
export type Filter = (typeof filters)[number];

const filterParams: Record<Exclude<Filter, "All">, string> = {
  Fall: "fall",
  Winter: "winter",
  "No prerequisites": "no-prerequisites",
};

export type ReturnFocus =
  | { kind: "detail" }
  | { kind: "panel-link"; href: string; index: number }
  | { kind: "row"; code: string };

export interface SearchNavigationState {
  query: string;
  filter: Filter;
  selected: string | null;
  returnFocus?: ReturnFocus;
}

const historyKey = "coursewiseSearch";
const returnStorageKey = "coursewise:return-search";

export function parseFilter(raw: string | null): Filter {
  if (!raw) return "All";
  const normalized = raw.trim().toLowerCase();
  for (const filter of filters) {
    if (filter.toLowerCase() === normalized) return filter;
    if (filter !== "All" && filterParams[filter] === normalized) return filter;
  }
  return "All";
}

export function parseSelected(
  raw: string | null,
  courses: readonly Pick<Course, "code">[],
): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  return (
    courses.find(
      (course) =>
        courseSlug(course.code) === normalized || course.code.toLowerCase() === normalized,
    )?.code ?? null
  );
}

export function buildSearchUrl(
  pathname: string,
  { query, filter, selected }: Pick<SearchNavigationState, "query" | "filter" | "selected">,
): string {
  const params = new URLSearchParams();
  const q = query.trim();
  if (q) params.set("q", q);
  if (filter !== "All") params.set("filter", filterParams[filter]);
  if (selected) params.set("course", courseSlug(selected));
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

export function readSearchUrl(
  search: string,
  courses: readonly Pick<Course, "code">[],
): Pick<SearchNavigationState, "query" | "filter" | "selected"> {
  const params = new URLSearchParams(search);
  return {
    query: params.get("q")?.trim() ?? "",
    filter: parseFilter(params.get("filter")),
    selected: parseSelected(params.get("course"), courses),
  };
}

function isReturnFocus(value: unknown): value is ReturnFocus {
  if (!value || typeof value !== "object") return false;
  const target = value as Record<string, unknown>;
  if (target.kind === "detail") return true;
  if (target.kind === "panel-link") {
    return typeof target.href === "string" && typeof target.index === "number" && target.index >= 0;
  }
  if (target.kind === "row") return typeof target.code === "string";
  return false;
}

function parseSnapshot(
  value: unknown,
  courses: readonly Pick<Course, "code">[],
): SearchNavigationState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.query !== "string") return null;
  const filter = parseFilter(typeof raw.filter === "string" ? raw.filter : null);
  const selected = parseSelected(typeof raw.selected === "string" ? raw.selected : null, courses);
  const returnFocus = isReturnFocus(raw.returnFocus) ? raw.returnFocus : undefined;
  return { query: raw.query.trim(), filter, selected, ...(returnFocus ? { returnFocus } : {}) };
}

function readHistorySnapshot(
  courses: readonly Pick<Course, "code">[],
): SearchNavigationState | null {
  const state = history.state;
  if (!state || typeof state !== "object") return null;
  return parseSnapshot((state as Record<string, unknown>)[historyKey], courses);
}

function writeHistory(mode: "push" | "replace", snapshot: SearchNavigationState) {
  const existing =
    history.state && typeof history.state === "object"
      ? (history.state as Record<string, unknown>)
      : {};
  const nextState = { ...existing, [historyKey]: snapshot };
  const url = buildSearchUrl(location.pathname, snapshot);
  if (mode === "push") {
    history.pushState(nextState, "", url);
  } else {
    history.replaceState(nextState, "", url);
  }
}

function saveReturnSnapshot(snapshot: SearchNavigationState) {
  try {
    sessionStorage.setItem(returnStorageKey, JSON.stringify(snapshot));
  } catch {
    // Ignore storage errors; browser Back still restores from URL and history.state.
  }
}

function clearReturnSnapshot() {
  try {
    sessionStorage.removeItem(returnStorageKey);
  } catch {
    // Ignore storage errors.
  }
}

function consumeReferrerSnapshot(
  courses: readonly Pick<Course, "code">[],
): SearchNavigationState | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(returnStorageKey);
  } catch {
    return null;
  }
  if (!raw) return null;
  clearReturnSnapshot();
  if (!document.referrer) return null;
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== location.origin || !referrer.pathname.startsWith("/courses/")) {
      return null;
    }
    return parseSnapshot(JSON.parse(raw), courses);
  } catch {
    return null;
  }
}

function navigationType(): string | undefined {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
    return undefined;
  }
  const entry = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  return entry?.type;
}

function resolveSearchState(
  courses: readonly Pick<Course, "code">[],
  options: { allowReferrer: boolean; allowFocus: boolean },
): SearchNavigationState {
  const params = new URLSearchParams(location.search);
  const urlState = readSearchUrl(location.search, courses);
  const historyState = readHistorySnapshot(courses);

  if (options.allowReferrer && location.search === "" && !historyState) {
    const fromCoursePage = consumeReferrerSnapshot(courses);
    if (fromCoursePage) {
      writeHistory("replace", fromCoursePage);
      return options.allowFocus
        ? fromCoursePage
        : {
            query: fromCoursePage.query,
            filter: fromCoursePage.filter,
            selected: fromCoursePage.selected,
          };
    }
  } else {
    clearReturnSnapshot();
  }

  const filter = params.has("filter") ? urlState.filter : (historyState?.filter ?? "All");
  const selected = params.has("course") ? urlState.selected : (historyState?.selected ?? null);
  const returnFocus = options.allowFocus ? historyState?.returnFocus : undefined;

  return {
    query: urlState.query,
    filter,
    selected,
    ...(returnFocus ? { returnFocus } : {}),
  };
}

const matchesFilter = (course: Course, filter: Filter) =>
  filter === "All" ||
  (filter === "No prerequisites"
    ? course.prerequisiteWording === null
    : course.offered.includes(filter));

const count = (n: number, query: string) =>
  query === ""
    ? `${n} ${n === 1 ? "course" : "courses"}`
    : `${n} ${n === 1 ? "course matches" : "courses match"} “${query}”`;

/**
 * Clears a live-region label, then restores it in a later task so repeated identical
 * messages produce a distinct DOM mutation for screen readers. Returns a cancel callback.
 */
export function scheduleLiveAnnouncement(
  label: string,
  setText: (text: string) => void,
  schedule: (callback: () => void) => ReturnType<typeof setTimeout> = (callback) =>
    setTimeout(callback, 0),
  cancel: (handle: ReturnType<typeof setTimeout>) => void = clearTimeout,
): () => void {
  setText("");
  const handle = schedule(() => {
    setText(label);
  });
  return () => cancel(handle);
}

/**
 * Courses screen island: results, filter pills and the selected-course panel.
 * The search form lives in the page's title tile (see pages/index.astro); this takes it over by id.
 * Query, filter and selection stay synced with the URL and history state so searches can be shared
 * and navigating back from a course page restores state and focus.
 */
export function CourseSearch({ courses, formId }: { courses: Course[]; formId: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [selected, setSelected] = useState<string | null>(null);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{ target: ReturnFocus } | null>(null);
  const [announcementId, setAnnouncementId] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const allPill = useRef<HTMLButtonElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const detailLinkRef = useRef<HTMLAnchorElement>(null);
  const roadmapButtonRef = useRef<HTMLButtonElement>(null);
  // One calendar year per data file, so every course shares it.
  const [plan, save, storageError] = usePlan(courses[0]?.calendarYear ?? "");

  const availableCodes = useMemo(() => new Set(courses.map((course) => course.code)), [courses]);
  const found = searchCourses(courses, query);
  const shown = found.filter((course) => matchesFilter(course, filter));
  // An exact code match sorts first, so it is selected by default.
  const current = shown.find((course) => course.code === selected) ?? shown[0];
  const resultLabel =
    found.length === 0 ? `No courses match “${query}”` : count(shown.length, query);

  const latestRef = useRef({ courses, query, filter, current });
  latestRef.current = { courses, query, filter, current };

  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement;
    const input = form.elements.namedItem("q") as HTMLInputElement;

    const applyRestored = (options: { allowReferrer: boolean; allowFocus: boolean }) => {
      const next = resolveSearchState(latestRef.current.courses, options);
      setAnnouncementId(0);
      setAnnouncement("");
      input.value = next.query;
      setQuery(next.query);
      setFilter(next.filter);
      setSelected(next.selected);
      if (next.returnFocus) {
        setPendingFocus({ target: next.returnFocus });
      }
    };

    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      const q = input.value.trim();
      const activeFilter = latestRef.current.filter;
      clearReturnSnapshot();
      writeHistory("push", { query: q, filter: activeFilter, selected: null });
      setAnnouncement("");
      setAnnouncementId((id) => id + 1);
      setQuery(q);
      setSelected(null);
    };

    const onPopState = () => {
      applyRestored({ allowReferrer: false, allowFocus: true });
    };

    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      applyRestored({ allowReferrer: false, allowFocus: true });
    };

    const onDocumentClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!panelRef.current?.contains(anchor)) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      const { query: q, filter: activeFilter, current: activeCourse } = latestRef.current;
      if (!href || !activeCourse) return;

      let returnFocus: ReturnFocus;
      if (anchor === detailLinkRef.current) {
        returnFocus = { kind: "detail" };
      } else {
        const matches = Array.from(
          panelRef.current.querySelectorAll<HTMLAnchorElement>("a[href]"),
        ).filter((el) => el !== detailLinkRef.current && el.getAttribute("href") === href);
        returnFocus = {
          kind: "panel-link",
          href,
          index: Math.max(0, matches.indexOf(anchor)),
        };
      }

      const snapshot: SearchNavigationState = {
        query: q,
        filter: activeFilter,
        selected: activeCourse.code,
        returnFocus,
      };
      writeHistory("replace", snapshot);
      if (href.startsWith("/courses/")) {
        saveReturnSnapshot(snapshot);
      }
    };

    applyRestored({
      allowReferrer: true,
      allowFocus: navigationType() !== "reload",
    });

    form.addEventListener("submit", onSubmit);
    addEventListener("popstate", onPopState);
    addEventListener("pageshow", onPageShow);
    document.addEventListener("click", onDocumentClick);
    return () => {
      form.removeEventListener("submit", onSubmit);
      removeEventListener("popstate", onPopState);
      removeEventListener("pageshow", onPageShow);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [formId]);

  useEffect(() => {
    if (!pendingFocus) return;
    const { target } = pendingFocus;
    let element: HTMLElement | null = null;
    if (target.kind === "detail") {
      element = detailLinkRef.current;
    } else if (target.kind === "panel-link") {
      const matches = Array.from(
        panelRef.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [],
      ).filter((el) => el !== detailLinkRef.current && el.getAttribute("href") === target.href);
      element = matches[target.index] ?? matches[0] ?? null;
    } else if (target.kind === "row") {
      element =
        Array.from(
          resultsRef.current?.querySelectorAll<HTMLButtonElement>("button[data-course-code]") ?? [],
        ).find((el) => el.dataset.courseCode === target.code) ?? null;
    }
    if (!element) {
      element =
        resultsRef.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]') ??
        ((document.getElementById(formId) as HTMLFormElement | null)?.elements.namedItem(
          "q",
        ) as HTMLElement | null);
    }
    element?.focus();
    setPendingFocus(null);
  }, [pendingFocus, formId]);

  useEffect(() => {
    if (announcementId === 0) return;
    return scheduleLiveAnnouncement(resultLabel, setAnnouncement);
  }, [announcementId, resultLabel]);

  const selectFilter = (nextFilter: Filter) => {
    const nextShown = found.filter((course) => matchesFilter(course, nextFilter));
    const nextSelected =
      selected && nextShown.some((course) => course.code === selected) ? selected : null;
    clearReturnSnapshot();
    setAnnouncement("");
    setAnnouncementId((id) => id + 1);
    setFilter(nextFilter);
    setSelected(nextSelected);
    writeHistory("replace", { query, filter: nextFilter, selected: nextSelected });
  };

  const selectCourse = (code: string) => {
    clearReturnSnapshot();
    setSelected(code);
    writeHistory("replace", { query, filter, selected: code });
  };

  const results =
    found.length === 0 ? (
      <section className={`${styles.tile} ${styles.main}`} aria-labelledby="results-heading">
        <h2 id="results-heading" className={styles.heading}>
          {resultLabel}
        </h2>
        <ul className={styles.hints}>
          <li>Check the code, or try part of the title.</li>
          <li>The course may not be in this calendar year.</li>
        </ul>
      </section>
    ) : (
      <div className={styles.body}>
        <section className={`${styles.tile} ${styles.main}`} aria-labelledby="results-heading">
          <div className={styles.bar}>
            <h2 id="results-heading" className={styles.heading}>
              {resultLabel}
            </h2>
            <fieldset aria-label="Show only" className={styles.pills}>
              {filters.map((f) => (
                <button
                  key={f}
                  ref={f === "All" ? allPill : undefined}
                  type="button"
                  className={styles.pill}
                  aria-pressed={filter === f}
                  onClick={() => selectFilter(f)}
                >
                  {f}
                </button>
              ))}
            </fieldset>
          </div>
          {shown.length > 0 ? (
            <ul ref={resultsRef} className={styles.rows}>
              {shown.map((course) => (
                <CourseRow
                  key={course.code}
                  course={course}
                  current={course === current}
                  onSelect={() => selectCourse(course.code)}
                  plan={plan}
                  save={save}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>
              Nothing matches that filter.{" "}
              <button
                type="button"
                className={styles.showAll}
                onClick={() => {
                  selectFilter("All");
                  allPill.current?.focus();
                }}
              >
                Show all
              </button>
            </p>
          )}
        </section>
        {current && (
          <CoursePanel
            availableCodes={availableCodes}
            course={current}
            detailLinkRef={detailLinkRef}
            onOpenRoadmap={() => setRoadmapOpen(true)}
            panelRef={panelRef}
            plan={plan}
            roadmapButtonRef={roadmapButtonRef}
            save={save}
          />
        )}
        {roadmapOpen && current && (
          <RoadmapModal
            course={current}
            courses={courses}
            plan={plan}
            onSavePlan={save}
            onClose={() => {
              setRoadmapOpen(false);
              requestAnimationFrame(() => roadmapButtonRef.current?.focus());
            }}
          />
        )}
      </div>
    );
  return (
    <>
      <div className="visually-hidden" role="status" aria-atomic="true">
        {announcement}
      </div>
      {storageError && (
        <p role="alert" className={styles.error}>
          {storageError}
        </p>
      )}
      {results}
    </>
  );
}

interface PlanProps {
  /** null until the plan has been read from this browser: no results or toggles yet. */
  plan: Plan | null;
  save: (plan: Plan) => void;
}

function CourseRow({
  course,
  current,
  onSelect,
  plan,
  save,
}: PlanProps & {
  course: Course;
  current: boolean;
  onSelect: () => void;
}) {
  return (
    <li className={styles.row}>
      <button
        type="button"
        className={styles.rowButton}
        aria-current={current || undefined}
        data-course-code={course.code}
        onClick={onSelect}
      >
        <span className={styles.code} data-code>
          {course.code}
        </span>
        <span className={styles.rowText}>
          <span className={styles.title}>{course.title}</span>
          <span className={styles.terms}>{course.offered.join(", ")}</span>
        </span>
        {plan && <CourseStatus summary={summarize(checkCourse(course, plan))} />}
      </button>
      {plan && <PlanToggle course={course} plan={plan} save={save} compact />}
    </li>
  );
}

function CoursePanel({
  course,
  plan,
  save,
  availableCodes,
  panelRef,
  detailLinkRef,
  roadmapButtonRef,
  onOpenRoadmap,
}: PlanProps & {
  course: Course;
  availableCodes: ReadonlySet<string>;
  panelRef: RefObject<HTMLElement | null>;
  detailLinkRef: RefObject<HTMLAnchorElement | null>;
  roadmapButtonRef: RefObject<HTMLButtonElement | null>;
  onOpenRoadmap: () => void;
}) {
  const calendar = `${calendarLabel(course.calendarYear)} calendar`;
  return (
    <aside
      ref={panelRef}
      className={`${styles.tile} ${styles.side}`}
      aria-label="Selected course"
      aria-live="polite"
    >
      <div className={styles.panelHead}>
        <span className={styles.panelCode}>{course.code}</span>
        <h2 className={styles.panelTitle}>{course.title}</h2>
        <span className={styles.facts}>{courseFacts(course)}</span>
      </div>
      <div>
        <h3 className={styles.subheading}>
          {plan ? "Prerequisites, checked against your plan" : "Prerequisites"}
        </h3>
        <RequirementLines
          rule={course.rule}
          currentCode={course.code}
          availableCodes={availableCodes}
          lines={plan ? checkCourse(course, plan) : uncheckedLines(course)}
        />
        {course.prerequisiteWording !== null && (
          <div className={styles.wording}>
            <span className={styles.wordingLabel}>Official wording</span>
            <span>“{course.prerequisiteWording}”</span>
            <a href={course.officialUrls.calendar}>See it in the {calendar}</a>
          </div>
        )}
      </div>
      {plan && <PlanToggle course={course} plan={plan} save={save} />}
      <a
        ref={detailLinkRef}
        className={styles.secondary}
        href={`/courses/${courseSlug(course.code)}`}
      >
        Full course page
      </a>
      <button
        ref={roadmapButtonRef}
        type="button"
        className={styles.secondary}
        onClick={onOpenRoadmap}
      >
        View roadmap
      </button>
    </aside>
  );
}
