import { COMPARISON } from '../_data/landing';

export function ComparisonTable() {
	return (
		<section className="border-border relative border-t py-16">
			<div className="via-accent/20 absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent to-transparent" />
			<div className="mx-auto max-w-4xl px-6">
				<div className="mb-12 text-center">
					<p className="text-accent-text mb-3 text-xs font-semibold tracking-widest uppercase">
						Comparison
					</p>
					<h2 className="mb-3 text-2xl font-bold sm:text-3xl">
						Why Pay When It&apos;s Free?
					</h2>
					<p className="text-secondary">Compare PicEdit with paid alternatives</p>
				</div>
				<div className="card overflow-hidden">
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead>
								<tr className="border-border border-b">
									<th className="text-secondary px-3 py-4 text-left font-medium sm:px-6">
										Feature
									</th>
									<th className="text-accent-text bg-accent-soft px-3 py-4 font-semibold sm:px-6">
										PicEdit
									</th>
									<th className="text-secondary px-3 py-4 font-medium sm:px-6">
										remove.bg
									</th>
									<th className="text-secondary px-3 py-4 font-medium sm:px-6">
										TinyPNG
									</th>
									<th className="text-secondary px-3 py-4 font-medium sm:px-6">
										iLoveIMG
									</th>
								</tr>
							</thead>
							<tbody>
								{COMPARISON.map((row, i) => (
									<tr
										key={row.feature}
										className={i % 2 === 0 ? 'bg-white/1' : ''}
									>
										<td className="px-3 py-3 font-medium sm:px-6">
											{row.feature}
										</td>
										{[row.picedit, row.removebg, row.tinypng, row.iloveimg].map(
											(val, j) => (
												<td
													key={j}
													className={`px-3 py-3 sm:px-6 text-center${j === 0 ? ' bg-accent-soft' : ''}`}
												>
													{val === true ? (
														<span className="bg-success-soft inline-flex h-5 w-5 items-center justify-center rounded-full">
															<svg
																className="text-success h-3 w-3"
																fill="none"
																stroke="currentColor"
																viewBox="0 0 24 24"
															>
																<path
																	strokeLinecap="round"
																	strokeLinejoin="round"
																	strokeWidth={3}
																	d="M5 13l4 4L19 7"
																/>
															</svg>
														</span>
													) : val === false ? (
														<span className="bg-error-soft inline-flex h-5 w-5 items-center justify-center rounded-full">
															<svg
																className="text-error h-3 w-3"
																fill="none"
																stroke="currentColor"
																viewBox="0 0 24 24"
															>
																<path
																	strokeLinecap="round"
																	strokeLinejoin="round"
																	strokeWidth={3}
																	d="M6 18L18 6M6 6l12 12"
																/>
															</svg>
														</span>
													) : (
														<span
															className={`text-xs font-medium ${j === 0 ? 'text-accent-text' : 'text-muted'}`}
														>
															{val as string}
														</span>
													)}
												</td>
											),
										)}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			</div>
		</section>
	);
}
