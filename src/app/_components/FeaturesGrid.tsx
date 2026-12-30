import { FEATURES } from '../_data/landing';

export function FeaturesGrid() {
	return (
		<section className="border-border relative border-t py-16">
			<div className="via-accent/20 absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent to-transparent" />
			<div className="mx-auto max-w-6xl px-6">
				<div className="mb-12 text-center">
					<p className="text-accent-text mb-3 text-xs font-semibold tracking-widest uppercase">
						Why PicEdit
					</p>
					<h2 className="mb-3 text-2xl font-bold sm:text-3xl">Built Different</h2>
					<p className="text-secondary">What sets PicEdit apart from paid alternatives</p>
				</div>
				<div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
					{FEATURES.map((f) => (
						<div key={f.title} className="card card-hover group p-6 text-center">
							<div className="bg-accent-soft text-accent-text mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-110">
								{f.icon}
							</div>
							<h3 className="mb-2 font-semibold">{f.title}</h3>
							<p className="text-secondary text-sm leading-relaxed">
								{f.description}
							</p>
						</div>
					))}
				</div>
			</div>
		</section>
	);
}
