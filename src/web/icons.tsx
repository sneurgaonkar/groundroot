// Every icon in the app, in one place. They stand beside a word and never
// replace it, so a screen reader doesn't hear them.
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, AudioLines, BookOpen, Bookmark, Bot, BrushCleaning, Building2, Cable, CalendarCheck, ChartColumn,
  ChartLine, ChevronDown, CircleAlert, CircleCheck, CircleDollarSign, CircleQuestionMark, Clock, Copy, Database, FileText, Globe, HeartPulse, History, House, Inbox, ListChecks, LogOut, Mail,
  Megaphone, Menu, MessagesSquare, Minus, Maximize2, Moon, MousePointerClick, PenLine, Plus, Presentation, Printer, Quote, Radar, Reply, ScrollText, Search, Settings, ShieldCheck,
  Sparkles, Sun, Table, TriangleAlert, UserPlus, Users, X, Zap, type LucideIcon,
} from "lucide-react";

const ICONS = {
  // Modules, by the name in module.json.
  home: House, numbers: ChartLine, reports: ChartColumn, ask: Sparkles, brain: BookOpen, voices: MessagesSquare, "weekly-review": CalendarCheck, "leadership-summary": Presentation,
  accounts: Building2, campaigns: Megaphone, "clean-up": BrushCleaning, automations: Zap, "follow-ups": Reply, signals: Radar, write: PenLine, connections: Cable,
  // Pages that belong to no module, by their address.
  "/people": Users, "/settings": Settings, "/assistant": Bot, "/your-data": Database, "/activity": ScrollText, "/health": HeartPulse, "/runs": History,
  // Kinds of tools.
  crm: Users, website: Globe, ads: Megaphone, calls: AudioLines, product: MousePointerClick, chat: MessagesSquare, calendar: CalendarCheck, warehouse: Database, ai: Bot, file: Table, links: Search,
  // What a button does, and the sign of a quote.
  send: ArrowUp, add: Plus, help: CircleQuestionMark, keep: Bookmark, copy: Copy, quote: Quote,
  // What happens with a customer.
  deal: CircleDollarSign, lead: UserPlus, email: Mail,
  // Signs.
  back: ArrowLeft, up: ArrowUpRight, down: ArrowDownRight, level: Minus, good: CircleCheck, warn: TriangleAlert, bad: CircleAlert, more: ChevronDown, search: Search, menu: Menu, close: X, leave: LogOut, empty: Inbox, page: FileText, press: ArrowRight, sun: Sun, moon: Moon, bigger: Maximize2, steps: ListChecks, activity: Activity, to: ArrowRight, later: Clock, safe: ShieldCheck, print: Printer,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const Drawn = ICONS[name];
  return <Drawn className="icon" size={size} strokeWidth={1.75} aria-hidden="true" focusable="false" />;
}
/** For a module or page that someone added and this list doesn't know. */
export const iconFor = (name: string): IconName => (Object.hasOwn(ICONS, name) ? (name as IconName) : "page");
