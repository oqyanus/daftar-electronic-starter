import NotebookApp from '@/components/NotebookApp';
import LocalAuthGate from '@/components/LocalAuthGate';

export default function Home() {
  return <LocalAuthGate><NotebookApp /></LocalAuthGate>;
}
