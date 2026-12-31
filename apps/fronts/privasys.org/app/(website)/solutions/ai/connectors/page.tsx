import { SolutionPage } from '~/app/components/solution-page';
import content from '~/content/solutions/privasys-ai.json';

export default function ConnectorsPage() {
    return <SolutionPage content={content.connectors} />;
}
