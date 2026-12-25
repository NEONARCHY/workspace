import { useInterfaceMessages } from "./useInterfaceLocale";
import { formatRussianDate } from "./date-time-format";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";

import { PopoverSurface, PopoverTrigger } from "@fluentui/react-components";
import { SlidingSegmented } from "./SlidingSegmented";
import { createTimeWheelMotion } from "./time-wheel-motion";
import { Popover } from "./workspace-motion";
import {
  CalendarLtr20Regular,
  ChevronLeft20Regular,
  ChevronRight20Regular,
  Clock20Regular,
} from "@fluentui/react-icons";

type PickerMode = "date" | "datetime" | "time";

interface WorkspaceDateTimePickerProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly mode?: PickerMode;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly min?: string;
  readonly dateFormat?: "long" | "numeric";
}

const monthNames = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
] as const;
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

function two(value: number) {
  return String(value).padStart(2, "0");
}

function dateKey(value: Date) {
  return `${value.getFullYear()}-${two(value.getMonth() + 1)}-${two(value.getDate())}`;
}

function datePart(value: string) {
  return value.includes("T") ? value.split("T")[0] ?? "" : value;
}

function timePart(value: string) {
  if (value.includes("T")) return (value.split("T")[1] ?? "").slice(0, 5);
  return /^\d{2}:\d{2}$/.test(value) ? value : "";
}

function validDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const result = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(result.getTime()) ? undefined : result;
}

function initialMonth(value: string, min?: string) {
  return validDate(datePart(value)) ?? validDate(datePart(min ?? "")) ?? new Date();
}

function displayValue(value: string, mode: PickerMode, dateFormat: "long" | "numeric") {
  if (!value) return mode === "date" ? "Выберите дату" : mode === "time" ? "Выберите время" : "Выберите дату и время";
  if (mode === "time") return value;
  const date = validDate(datePart(value));
  if (!date) return value;
  const formatted = formatRussianDate(date, { day: "2-digit", month: dateFormat === "numeric" ? "2-digit" : "long", year: "numeric" });
  return mode === "datetime" && timePart(value) ? `${formatted}, ${timePart(value)}` : formatted;
}

function calendarDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_unused, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

export function WorkspaceDateTimePicker({
  value,
  onChange,
  mode = "datetime",
  ariaLabel,
  disabled = false,
  required = false,
  min,
  dateFormat = "long",
}: WorkspaceDateTimePickerProps) {
  const interfaceMessage = useInterfaceMessages();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => initialMonth(value, min));
  const [clockMode, setClockMode] = useState<12 | 24>(24);
  const [calendarReturning, setCalendarReturning] = useState(false);
  const selectedDate = datePart(value);
  const selectedTime = timePart(value) || "09:00";
  const [hourText, minuteText] = selectedTime.split(":");
  const hour = Number(hourText || 9);
  const minute = Number(minuteText || 0);
  const hourWheel = useRef<HTMLDivElement>(null);
  const minuteWheel = useRef<HTMLDivElement>(null);
  const dialsRef = useRef<HTMLDivElement>(null);
  const wheelDelta = useRef({ hour: 0, minute: 0 });
  const wheelMotion = useRef<{ hour?: ReturnType<typeof createTimeWheelMotion>; minute?: ReturnType<typeof createTimeWheelMotion> }>({});
  const wheelPlacement = useRef<{ clockMode: number; hour: number; minute: number } | null>(null);
  const wheelDrag = useRef<{ pointerId: number; startY: number; lastY: number; moved: boolean } | null>(null);
  const suppressWheelClick = useRef(false);
  const days = useMemo(() => calendarDays(month), [month]);
  const minimumDate = datePart(min ?? "");

  useEffect(() => {
    if (!open || mode === "date") return;
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)");
    const motions = {
      hour: hourWheel.current ? createTimeWheelMotion(hourWheel.current, media?.matches) : undefined,
      minute: minuteWheel.current ? createTimeWheelMotion(minuteWheel.current, media?.matches) : undefined,
    };
    wheelMotion.current = motions;
    const update = () => { motions.hour?.setStatic(media?.matches ?? false); motions.minute?.setStatic(media?.matches ?? false); };
    media?.addEventListener?.("change", update);
    return () => { media?.removeEventListener?.("change", update); motions.hour?.dispose(); motions.minute?.dispose(); wheelMotion.current = {}; };
  }, [open, mode, clockMode]);

  useEffect(() => {
    if (!open || mode === "date") { wheelPlacement.current = null; return; }
    const hourIndex = clockMode === 24 ? hour : (hour % 12 || 12) - 1;
    const previous = wheelPlacement.current;
    const initial = !previous || previous.clockMode !== clockMode;
    if (initial) wheelDelta.current = { hour: 0, minute: 0 };
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce), (forced-colors: active)").matches ?? false;
    const place = (wheel: HTMLDivElement | null, index: number, kind: "hour" | "minute") => {
      if (!wheel) return;
      if (wheelMotion.current[kind]) wheelMotion.current[kind]?.moveTo(index * 34, initial || reduced);
      else wheel.scrollTop = index * 34;
    };
    if (initial || previous.hour !== hourIndex) place(hourWheel.current, hourIndex, "hour");
    if (initial || previous.minute !== minute) place(minuteWheel.current, minute, "minute");
    wheelPlacement.current = { clockMode, hour: hourIndex, minute };
  }, [open, mode, clockMode, hour, minute]);

  useEffect(() => {
    const dials = dialsRef.current;
    if (!open || mode === "date" || !dials) return;
    // Cancel native scroll latching before it starts. During an existing wheel
    // transaction Chromium may retain the old event target; hit-test the cursor
    // instead. This listener is local and never hijacks page scrolling/zoom.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const hit = typeof document.elementFromPoint === "function" ? document.elementFromPoint(event.clientX, event.clientY) : event.target;
      const target = hit instanceof Element ? hit.closest<HTMLDivElement>(".ws-time-wheel") : null;
      if (!target || target !== hourWheel.current && target !== minuteWheel.current) return;
      event.preventDefault();
      const kind = target === hourWheel.current ? "hour" : "minute";
      const delta = event.deltaY * (event.deltaMode === 1 ? 34 : event.deltaMode === 2 ? 168 : 1);
      if (Math.sign(wheelDelta.current[kind]) !== Math.sign(delta)) wheelDelta.current[kind] = 0;
      wheelDelta.current[kind] += delta;
      // Mouse notches often report 100–120 px, not one row (34 px).
      // Advance once per event; retain accumulation only for fine trackpad deltas.
      const steps = Math.sign(Math.trunc(wheelDelta.current[kind] / 34));
      if (!steps) return;
      wheelDelta.current[kind] = 0;
      const current = kind === "minute" ? minute : clockMode === 24 ? hour : (hour % 12 || 12) - 1;
      const index = Math.max(0, Math.min(kind === "minute" ? 59 : clockMode === 24 ? 23 : 11, current + steps));
      if (index === current) return;
      const nextHour = kind === "minute" ? hour : clockMode === 24 ? index : ((index + 1) % 12) + (hour >= 12 ? 12 : 0);
      const next = `${two(nextHour)}:${two(kind === "minute" ? index : minute)}`;
      onChange(mode === "time" ? next : `${selectedDate || dateKey(new Date())}T${next}`);
    };
    dials.addEventListener("wheel", wheel, { capture: true, passive: false });
    return () => dials.removeEventListener("wheel", wheel, { capture: true });
  }, [open, mode, clockMode, hour, minute, selectedDate, onChange]);

  const updateDate = (nextDate: string) => {
    if (mode === "date") {
      onChange(nextDate);
      setOpen(false);
      return;
    }
    onChange(`${nextDate}T${selectedTime}`);
  };
  const updateTime = (nextHour: number, nextMinute: number) => {
    const next = `${two(nextHour)}:${two(nextMinute)}`;
    onChange(mode === "time" ? next : `${selectedDate || dateKey(new Date())}T${next}`);
  };
  const handleWheelPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    wheelDrag.current = { pointerId: event.pointerId, startY: event.clientY, lastY: event.clientY, moved: false };
  };
  const handleWheelPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = wheelDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.abs(event.clientY - drag.startY) > 4) {
      drag.moved = true;
      wheelMotion.current[event.currentTarget.dataset.wheel === "hour" ? "hour" : "minute"]?.stop();
      event.currentTarget.classList.add("is-dragging");
      // Capture only actual drags: capturing pointerdown retargets the digit's
      // click to the wheel container and prevents direct time selection.
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (drag.moved) {
      event.preventDefault();
      event.currentTarget.scrollTop -= event.clientY - drag.lastY;
    }
    drag.lastY = event.clientY;
  };
  const handleWheelPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const kind = event.currentTarget.dataset.wheel === "hour" ? "hour" : "minute";
    const drag = wheelDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    wheelDrag.current = null;
    event.currentTarget.classList.remove("is-dragging");
    if (!drag.moved) return;
    suppressWheelClick.current = true;
    window.setTimeout(() => { suppressWheelClick.current = false; }, 0);
    const index = Math.max(0, Math.min(kind === "hour" ? visibleHours.length - 1 : 59, Math.round(event.currentTarget.scrollTop / 34)));
    if (wheelMotion.current[kind]) wheelMotion.current[kind]?.moveTo(index * 34);
    else event.currentTarget.scrollTop = index * 34;
    if (kind === "minute") updateTime(hour, index);
    else {
      const picked = visibleHours[index] ?? 0;
      updateTime(clockMode === 24 ? picked : (picked % 12) + (period === "PM" ? 12 : 0), minute);
    }
  };
  const handleWheelPointerCancel = (event: PointerEvent<HTMLDivElement>) => { wheelDrag.current = null; event.currentTarget.classList.remove("is-dragging"); };
  const handleWheelClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!suppressWheelClick.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressWheelClick.current = false;
  };
  const returnToToday = () => {
    const today = new Date();
    const key = dateKey(today);
    if (minimumDate && key < minimumDate) return;
    setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    setCalendarReturning(true);
    window.setTimeout(() => setCalendarReturning(false), 320);
    if (mode === "date" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      window.setTimeout(() => updateDate(key), 280);
    } else updateDate(key);
  };
  const twelveHour = hour % 12 || 12;
  const period = hour >= 12 ? "PM" : "AM";
  const visibleHours = clockMode === 24 ? Array.from({ length: 24 }, (_, index) => index) : Array.from({ length: 12 }, (_, index) => index + 1);

  return <><input
    className="ws-date-time-required-proxy"
    tabIndex={-1}
    aria-label={ariaLabel}
    required={required}
    disabled={disabled}
    value={value}
    onChange={(event) => onChange(event.target.value)}
    onInvalid={() => setOpen(true)}
  /><Popover open={open} onOpenChange={(_event, data) => {
    setOpen(data.open);
    if (data.open) setMonth(initialMonth(value, min));
  }} positioning="below-start" trapFocus>
    <PopoverTrigger disableButtonEnhancement>
      <button
        type="button"
        className={`ws-date-time-trigger${value ? " has-value" : ""}`}
        aria-label={interfaceMessage("{0}: открыть выбор", [ariaLabel ?? "Дата и время"])}
        disabled={disabled}
      >
        {mode === "time" ? <Clock20Regular aria-hidden="true" /> : <CalendarLtr20Regular aria-hidden="true" />}
        <span>{displayValue(value, mode, dateFormat)}</span>
      </button>
    </PopoverTrigger>
    <PopoverSurface className="ws-date-time-popover" aria-label={ariaLabel ?? "Выбор даты и времени"}>
      {mode !== "time" ? <div className="ws-calendar-panel">
        <header>
          <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Предыдущий месяц"><ChevronLeft20Regular /></button>
          <strong>{monthNames[month.getMonth()]} {month.getFullYear()}</strong>
          <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Следующий месяц"><ChevronRight20Regular /></button>
        </header>
        <div className="ws-calendar-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        <div className={`ws-calendar-days${calendarReturning ? " is-returning" : ""}`} role="grid">
          {days.map((date) => {
            const key = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
            const outside = date.getMonth() !== month.getMonth();
            const today = key === dateKey(new Date());
            return <button
              type="button"
              role="gridcell"
              key={key}
              className={`${outside ? "is-outside " : ""}${today ? "is-today " : ""}${selectedDate === key ? "is-selected" : ""}`}
              aria-selected={selectedDate === key}
              disabled={Boolean(minimumDate && key < minimumDate)}
              onClick={() => updateDate(key)}
            >{date.getDate()}</button>;
          })}
        </div>
        <button type="button" className="ws-calendar-today" disabled={Boolean(minimumDate && dateKey(new Date()) < minimumDate)} onClick={returnToToday}>Сегодня</button>
      </div> : null}
      {mode !== "date" ? <div className="ws-time-panel">
        <header><span><Clock20Regular aria-hidden="true" /> Время</span><SlidingSegmented as="span" className="ws-clock-mode" role="group" aria-label="Формат времени"><button type="button" aria-pressed={clockMode === 24} onClick={() => setClockMode(24)}>24</button><button type="button" aria-pressed={clockMode === 12} onClick={() => setClockMode(12)}>12</button></SlidingSegmented></header>
        <div className="ws-time-wheels">
          <div className="ws-time-dials" ref={dialsRef}>
          <div className="ws-time-wheel" ref={hourWheel} role="listbox" aria-label="Часы" data-wheel="hour" onPointerDown={handleWheelPointerDown} onPointerMove={handleWheelPointerMove} onPointerUp={handleWheelPointerUp} onPointerCancel={handleWheelPointerCancel} onClickCapture={handleWheelClickCapture}>{visibleHours.map((item) => {
            const selected = clockMode === 24 ? item === hour : item === twelveHour;
            const nextHour = clockMode === 24 ? item : (item % 12) + (period === "PM" ? 12 : 0);
            return <button type="button" role="option" aria-selected={selected} key={item} onClick={() => updateTime(nextHour, minute)}><span className="ws-time-digit">{two(item)}</span></button>;
          })}</div>
          <span className="ws-time-separator">:</span>
          <div className="ws-time-wheel" ref={minuteWheel} role="listbox" aria-label="Минуты" data-wheel="minute" onPointerDown={handleWheelPointerDown} onPointerMove={handleWheelPointerMove} onPointerUp={handleWheelPointerUp} onPointerCancel={handleWheelPointerCancel} onClickCapture={handleWheelClickCapture}>{Array.from({ length: 60 }, (_, item) => <button type="button" role="option" aria-selected={item === minute} key={item} onClick={() => updateTime(hour, item)}><span className="ws-time-digit">{two(item)}</span></button>)}</div>
          </div>
          {clockMode === 12 ? <SlidingSegmented className="ws-time-period" role="group" aria-label="Половина дня"><button type="button" aria-pressed={period === "AM"} onClick={() => updateTime(hour % 12, minute)}>AM</button><button type="button" aria-pressed={period === "PM"} onClick={() => updateTime((hour % 12) + 12, minute)}>PM</button></SlidingSegmented> : null}
        </div>
      </div> : null}
      <footer className="ws-date-time-actions">
        <button type="button" onClick={() => onChange("")}>Очистить</button>
        <button type="button" className="primary" disabled={required && !value} onClick={() => setOpen(false)}>Готово</button>
      </footer>
    </PopoverSurface>
  </Popover></>;
}
