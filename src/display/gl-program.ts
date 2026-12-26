/** A linked program and its uniform locations, looked up as they are used. */
export class Program {
  readonly handle: WebGLProgram;
  private readonly gl: WebGL2RenderingContext;
  private readonly shaders: WebGLShader[];
  private readonly locations = new Map<string, WebGLUniformLocation | null>();

  constructor(gl: WebGL2RenderingContext, vert: string, frag: string) {
    this.gl = gl;
    this.shaders = [this.compile(gl.VERTEX_SHADER, vert), this.compile(gl.FRAGMENT_SHADER, frag)];
    this.handle = gl.createProgram()!;
    for (const s of this.shaders) gl.attachShader(this.handle, s);
    gl.linkProgram(this.handle);
    if (!gl.getProgramParameter(this.handle, gl.LINK_STATUS)) {
      throw new Error('Shader link failed: ' + gl.getProgramInfoLog(this.handle));
    }
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error('Shader compile failed: ' + gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  at(name: string): WebGLUniformLocation | null {
    let loc = this.locations.get(name);
    if (loc === undefined) {
      loc = this.gl.getUniformLocation(this.handle, name);
      this.locations.set(name, loc);
    }
    return loc;
  }

  float(name: string, v: number): void { this.gl.uniform1f(this.at(name), v); }
  int(name: string, v: number): void { this.gl.uniform1i(this.at(name), v); }
  vec2(name: string, x: number, y: number): void { this.gl.uniform2f(this.at(name), x, y); }
  ivec2(name: string, x: number, y: number): void { this.gl.uniform2i(this.at(name), x, y); }

  dispose(): void {
    for (const s of this.shaders) this.gl.deleteShader(s);
    this.gl.deleteProgram(this.handle);
  }
}
