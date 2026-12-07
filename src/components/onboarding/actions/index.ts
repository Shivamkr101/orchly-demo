import type { WizardState } from '../useWizardState';
import type { OnboardingStep } from '../registry';
import { createPersistenceActions } from './persistence';
import { createWorkspaceActions } from './workspace';
import { createGscActions } from './gsc';
import { createTopicActions } from './topics';
import { createStepActions } from './continue';

/**
 * The wizard's actions, built fresh each render over that render's state and step order, exactly as
 * functions declared inside the component would be.
 */
export function buildWizardActions(s: WizardState, steps: readonly OnboardingStep[]) {
  const persistence = createPersistenceActions(s);
  const navigation = createStepActions(s, steps, persistence.saveOnboardingState);
  const workspace = createWorkspaceActions(s, persistence, navigation.completeStep);
  const gsc = createGscActions(s, workspace.ensureWorkspace);
  const topics = createTopicActions(s, persistence.ensureScrapedContent, steps.map((step) => step.key));
  return { ...persistence, ...navigation, ...workspace, ...gsc, ...topics };
}

type WizardActions = ReturnType<typeof buildWizardActions>;
export type Wizard = WizardState & WizardActions;
