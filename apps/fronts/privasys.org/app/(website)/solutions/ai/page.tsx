import { SolutionPage } from '~/app/components/solution-page';
import content from '~/content/solutions/privasys-ai.json';

export default function AISolution() {
    return <SolutionPage content={content.ai} balance />;
}
