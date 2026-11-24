import NotebookApp from '@/components/NotebookApp';
import LocalAuthGate from '@/components/LocalAuthGate';
import LocalVaultPrimaryGate from '@/components/LocalVaultPrimaryGate';

export default function Home() {
  return <LocalAuthGate><LocalVaultPrimaryGate><NotebookApp /></LocalVaultPrimaryGate></LocalAuthGate>;
}
