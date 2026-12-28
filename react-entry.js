import React from 'react';
import { createRoot } from 'react-dom/client';
import ActiveCampaignsList from './components/campaigns/ActiveCampaignsList';
import AssociationsPanelHost from './components/associations/associations-panel';
import YoutubeVideoAcquirePanel from './components/acquire/youtube-video-acquire-panel';
import YoutubeFeedPanel from './components/acquire/youtube-feed-panel';
import AssetRenditionsPanel from './components/assets/asset-renditions-panel';
import InvitationsPanel from './components/invitations/invitations-panel';
import ConnectionsPanel from './components/connections/connections-panel';
import AiSpendSummary from './components/observe/ai-spend-summary';
import AiQuotaPage from './components/settings/ai-quota-page';
import AiKeysPanel from './components/settings/ai-keys-panel';
import AiProviderPanel from './components/settings/ai-provider-panel';
import NoWorkspacePanel from './components/invitations/no-workspace-panel';
import FontsManager from './components/fonts/fonts-manager';
import WordPressExportPanel from './components/settings/wordpress-export-panel';
import ProjectSharePanel from './components/settings/project-share-panel';
import RedirectsPanel from './components/settings/redirects-panel';
import InboundEmailPanel from './components/settings/inbound-email-panel';
import YoutubeOutreachPanel from './components/youtube-outreach/youtube-outreach-panel';
import SubstackNotesPanel from './components/substack-notes/substack-notes-panel';
import SubstackMinerPanel from './components/substack-miner/substack-miner-panel';
import RedditCommentsPanel from './components/reddit-comments/reddit-comments-panel';
import DmListPanel from './components/dm-list/dm-list-panel';
import ActivityListPanel from './components/activity-list/activity-list-panel';
import CrmTimelinePanel from './components/crm-timeline/crm-timeline-panel';
import CrmPipelineBoard from './components/crm-pipeline/crm-pipeline-board';
import CrmTasksPanel from './components/crm-tasks/crm-tasks-panel';
import CrmFindPanel from './components/crm-find/crm-find-panel';
import CrmImportPanel from './components/crm-import/crm-import-panel';
import OutreachWizardPanel from './components/outreach-wizard/outreach-wizard-panel';

// Host ids that should receive an Associations panel. The vanilla screen names
// the open object by dispatching starcaster:associations-target at the panel.
const ASSOCIATION_PANEL_HOSTS = [
  'messagingTweetAssociationsRoot',
  'messagingPostAssociationsRoot',
];

// Wait for the DOM to be fully loaded
document.addEventListener('DOMContentLoaded', () => {
  const campaignsRootHost = document.getElementById('campaignsReactRoot');

  if (campaignsRootHost) {
    const root = createRoot(campaignsRootHost);
    root.render(<ActiveCampaignsList />);
  }

  const assetRenditionsHost = document.getElementById('assetRenditionsRoot');

  if (assetRenditionsHost) {
    createRoot(assetRenditionsHost).render(<AssetRenditionsPanel />);
  }

  const aiKeysHost = document.getElementById('aiKeysReactRoot');

  if (aiKeysHost) {
    createRoot(aiKeysHost).render(<AiKeysPanel />);
  }

  const aiProviderHost = document.getElementById('aiProviderReactRoot');

  if (aiProviderHost) {
    createRoot(aiProviderHost).render(<AiProviderPanel />);
  }

  const aiSpendHost = document.getElementById('aiSpendReactRoot');

  if (aiSpendHost) {
    createRoot(aiSpendHost).render(<AiSpendSummary />);
  }

  const aiQuotaHost = document.getElementById('aiQuotaReactRoot');

  if (aiQuotaHost) {
    createRoot(aiQuotaHost).render(<AiQuotaPage />);
  }

  const invitationsHost = document.getElementById('invitationsReactRoot');

  if (invitationsHost) {
    createRoot(invitationsHost).render(<InvitationsPanel />);
  }

  const connectionsHost = document.getElementById('connectionsReactRoot');

  if (connectionsHost) {
    createRoot(connectionsHost).render(<ConnectionsPanel />);
  }

  const inboundEmailHost = document.getElementById('inboundEmailReactRoot');

  if (inboundEmailHost) {
    createRoot(inboundEmailHost).render(<InboundEmailPanel />);
  }

  const projectShareHost = document.getElementById('projectShareReactRoot');

  if (projectShareHost) {
    createRoot(projectShareHost).render(<ProjectSharePanel />);
  }

  const projectRedirectsHost = document.getElementById('projectRedirectsReactRoot');

  if (projectRedirectsHost) {
    createRoot(projectRedirectsHost).render(<RedirectsPanel />);
  }

  const wordpressExportHost = document.getElementById('wordpressExportReactRoot');

  if (wordpressExportHost) {
    createRoot(wordpressExportHost).render(<WordPressExportPanel />);
  }

  const fontsHost = document.getElementById('assetsFontsReactRoot');

  if (fontsHost) {
    createRoot(fontsHost).render(<FontsManager />);
  }

  const youtubeOutreachHost = document.getElementById('youtubeOutreachReactRoot');

  if (youtubeOutreachHost) {
    createRoot(youtubeOutreachHost).render(<YoutubeOutreachPanel />);
  }

  const substackNotesHost = document.getElementById('substackNotesReactRoot');

  if (substackNotesHost) {
    createRoot(substackNotesHost).render(<SubstackNotesPanel />);
  }

  const dmListHost = document.getElementById('dmListReactRoot');

  if (dmListHost) {
    createRoot(dmListHost).render(<DmListPanel />);
  }

  const activityListHost = document.getElementById('activityListReactRoot');

  if (activityListHost) {
    createRoot(activityListHost).render(<ActivityListPanel />);
  }

  const crmTimelineHost = document.getElementById('crmTimelineReactRoot');

  if (crmTimelineHost) {
    createRoot(crmTimelineHost).render(<CrmTimelinePanel />);
  }

  const crmPipelineHost = document.getElementById('crmPipelineReactRoot');

  if (crmPipelineHost) {
    createRoot(crmPipelineHost).render(<CrmPipelineBoard />);
  }

  const crmTasksHost = document.getElementById('crmTasksReactRoot');

  if (crmTasksHost) {
    createRoot(crmTasksHost).render(<CrmTasksPanel />);
  }

  const crmFindHost = document.getElementById('crmFindReactRoot');

  if (crmFindHost) {
    createRoot(crmFindHost).render(<CrmFindPanel />);
  }

  const crmImportHost = document.getElementById('crmImportReactRoot');

  if (crmImportHost) {
    createRoot(crmImportHost).render(<CrmImportPanel />);
  }

  const substackMinerHost = document.getElementById('substackMinerReactRoot');

  if (substackMinerHost) {
    createRoot(substackMinerHost).render(<SubstackMinerPanel />);
  }

  const redditCommentsHost = document.getElementById('redditCommentsReactRoot');

  if (redditCommentsHost) {
    createRoot(redditCommentsHost).render(<RedditCommentsPanel />);
  }

  const outreachWizardHost = document.getElementById('outreachWizardReactRoot');

  if (outreachWizardHost) {
    createRoot(outreachWizardHost).render(<OutreachWizardPanel />);
  }

  const noWorkspaceHost = document.getElementById('noWorkspaceReactRoot');

  if (noWorkspaceHost) {
    createRoot(noWorkspaceHost).render(<NoWorkspacePanel />);
  }

  ASSOCIATION_PANEL_HOSTS.forEach((hostId) => {
    const host = document.getElementById(hostId);
    if (!host) return;
    createRoot(host).render(<AssociationsPanelHost hostId={hostId} />);
  });

  const youtubeAcquireHost = document.getElementById('youtubeVideoAcquireRoot');

  if (youtubeAcquireHost) {
    createRoot(youtubeAcquireHost).render(<YoutubeVideoAcquirePanel />);
  }

  const youtubeFeedHost = document.getElementById('youtubeFeedRoot');

  if (youtubeFeedHost) {
    createRoot(youtubeFeedHost).render(<YoutubeFeedPanel />);
  }
});
