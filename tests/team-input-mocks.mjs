// Stand-ins for the team-input modules so the JSX render tests can load views that use them.
import * as formatMod from '../src/lib/format.js';
import * as v63Mod from '../src/lib/v63.js';

const ok = async () => ({ row: null, error: '' });
export const TEAM_INPUT_MOCKS = {
  '../lib/format.js': formatMod,
  '../lib/v63.js': v63Mod,
  '../lib/submissions.js': {
    __esModule: true,
    INPUT_ROLES: ['realtor', 'reviewer', 'lender'],
    KIND_LABEL: {}, STATUS_LABEL: {}, MY_STATUS_LABEL: {},
    canSendInput: () => false,
    inputError: () => '',
    saveInput: ok, saveOrRenew: ok, answerInput: ok,
    removeInput: async () => '',
    useSubmissions: () => ({ rows: [], reload: () => {} }),
    waitingCount: () => 0,
    whatIfChanges: () => [],
    pendingComps: () => [],
    buyerName: () => 'the buyer',
    useAutoSaveInput: () => ({ state: 'idle', message: '', savedAt: null, reset: () => {} }),
  },
  './SavedNote.jsx': { __esModule: true, SavedNote: () => null },
  '../components/SavedNote.jsx': { __esModule: true, SavedNote: () => null },
  '../components/TeamInput.jsx': {
    __esModule: true,
    MyInput: () => null,
    TeamInbox: () => null,
    useTeamInputBadge: () => 0,
  },
  '../components/MyPageLink.jsx': { __esModule: true, default: () => null, teamPageHref: () => '' },
  './components/MyPageLink.jsx': { __esModule: true, default: () => null, teamPageHref: () => '' },
};
