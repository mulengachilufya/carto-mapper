import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { CreateWizard } from "@/components/create/CreateWizard";
import { CreateWorkspace } from "./CreateWorkspace";

export const metadata = { title: "Create a map · CartoMapper" };

export default function CreatePage() {
  return (
    <>
      <Header />
      <CreateWorkspace>
        <CreateWizard />
      </CreateWorkspace>
      <Footer />
    </>
  );
}
