import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { CreateWizard } from "@/components/create/CreateWizard";
import styles from "./create.module.css";

export const metadata = { title: "Create a map · CartoMapper" };

export default function CreatePage() {
  return (
    <>
      <Header />
      <main className={`${styles.workspace} flex-1`}>
        <div className="mx-auto w-full max-w-6xl px-5 py-10 lg:px-8 lg:py-14">
          <CreateWizard />
        </div>
      </main>
      <Footer />
    </>
  );
}
