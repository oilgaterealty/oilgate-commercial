// Public entry point for embedding Oilgate Acquisitions inside a host app (e.g. Oilgate Realty)
// or wrapping it with the standalone oilgate-commercial shell.
export {
  AcquisitionsProvider,
  VIEWER_REQUEST_ROLES,
  getAcquisitionsHost,
  setAcquisitionsHost,
  summarizeOpenViews,
  useAcquisitionsHost,
} from './host.js';
export { BUCKET, getSupabaseClient, setSupabaseClient, supabase } from './lib/supabase.js';
export { default as DealRoom } from './views/DealRoom.jsx';
export { default as Skeleton } from './components/Skeleton.jsx';
export {
  Abbr,
  Badge,
  Button,
  Card,
  CardTitle,
  Empty,
  Field,
  GlossaryText,
  InfoTip,
  JumpNav,
  OverlayTrigger,
  PropertyHead,
  Tabs,
  useSectionScroll,
} from './components/Shell.jsx';
